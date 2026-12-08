// js/tasks.js - EasyReferral Tasks (Complete Fixed - Explore + Create + Cancel Refund)
(function () {
  'use strict';

  const TASK_CATEGORIES = [
    'Crypto & Exchanges',
    'Wallets & Fintech',
    'Apps & Games',
    'Shopping & Rewards',
    'Social & Communities',
    'Other'
  ];

  const MAX_TASK_IMAGE_BYTES = 5 * 1024 * 1024;
  const ALLOWED_TASK_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const CANCEL_COMMISSION_RATE = 0.1; // 10% commission on task cancel / refund

  const TaskModuleState = {
    platformSettings: {
      minWorkers: 1,
      maxWorkers: 500,
      minWorkerReward: 1,
      maxWorkerReward: 100000
    },
    myTasks: [],
    exploreTasks: [],
    submittedTaskIds: new Set(),
    activeCategoryFilter: 'ALL',
    searchQuery: '',
    selectedTaskFile: null,
    selectedTaskPreviewUrl: '',
    myTasksUnsub: null,
    exploreTasksUnsub: null,
    workerSubmissionsUnsub: null,
    settingsUnsub: null,
    isCreating: false
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isValidReferralUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
      const parsed = new URL(rawUrl.trim());
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch (_) {
      return false;
    }
  }

  function validateTaskScreenshot(file) {
    if (!file) {
      return 'Please upload a task screenshot (JPG, PNG, or WEBP) so workers can see it.';
    }
    if (!ALLOWED_TASK_IMAGE_TYPES.includes(file.type)) {
      return 'Unsupported image format. Upload a JPG, PNG, or WEBP screenshot.';
    }
    if (file.size > MAX_TASK_IMAGE_BYTES) {
      return 'Screenshot size must be 5 MB or less.';
    }
    return null;
  }

  function compressTaskScreenshotToBase64(file, maxWidth = 600, quality = 0.5) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          try {
            const width = img.naturalWidth || img.width || 1;
            const height = img.naturalHeight || img.height || 1;
            const scale = width > maxWidth ? maxWidth / width : 1;
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(width * scale));
            canvas.height = Math.max(1, Math.round(height * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('Canvas unavailable for screenshot compression.'));
              return;
            }
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/jpeg', quality));
          } catch (err) {
            reject(err);
          }
        };
        img.onerror = () => reject(new Error('Failed to load screenshot image.'));
        img.src = reader.result;
      };
      reader.onerror = () => reject(new Error('Failed to read screenshot file.'));
      reader.readAsDataURL(file);
    });
  }

  /**
   * Minimum worker reward = 1 Diamond.
   * Completion commission = 0 (admin gets no commission on task completion).
   */
  function calculateTaskBudget(workerRewardPerWorker, totalWorkers) {
    const minReward = Math.max(1, Number(TaskModuleState.platformSettings.minWorkerReward || 1));
    const workerReward = Math.max(minReward, Math.floor(Number(workerRewardPerWorker || minReward)));
    const workers = Math.max(0, Math.floor(Number(totalWorkers || 0)));
    const posterRewardPerWorker = workerReward;
    const commissionPerTask = 0;
    const totalHoldDiamonds = posterRewardPerWorker * workers;
    return {
      posterRewardPerWorker,
      totalWorkers: workers,
      workerRewardPerTask: workerReward,
      commissionPerTask,
      totalHoldDiamonds
    };
  }

  function calculateCancelRefundSplit(remainingHeldDiamonds) {
    const held = Math.max(0, Math.floor(Number(remainingHeldDiamonds || 0)));
    const commissionDiamonds = Math.floor(held * CANCEL_COMMISSION_RATE);
    const refundDiamonds = Math.max(0, held - commissionDiamonds);
    return { held, commissionDiamonds, refundDiamonds };
  }

  function subscribeToPlatformSettings() {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db) return;
    if (TaskModuleState.settingsUnsub) TaskModuleState.settingsUnsub();
    TaskModuleState.settingsUnsub = fb.db.collection('settings').doc('platform').onSnapshot((snap) => {
      if (snap.exists) {
        const data = snap.data() || {};
        TaskModuleState.platformSettings = {
          ...TaskModuleState.platformSettings,
          minWorkers: Number(data.minWorkers || 1),
          maxWorkers: Number(data.maxWorkers || 500),
          minWorkerReward: 1,
          maxWorkerReward: Number(data.maxWorkerReward || data.maxPosterReward || 100000)
        };
      }
    }, () => {});
  }

  function loadExploreTasks() {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db) return;
    if (TaskModuleState.exploreTasksUnsub) TaskModuleState.exploreTasksUnsub();
    TaskModuleState.exploreTasksUnsub = fb.db.collection('tasks').where('status', '==', 'active').onSnapshot((snap) => {
      TaskModuleState.exploreTasks = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (window.EasyReferralNav && window.EasyReferralNav.getCurrentRoute() === 'explore') renderExploreTasks();
    }, () => {});
  }

  function subscribeToMyTasks(uid) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !uid) return;
    if (TaskModuleState.myTasksUnsub) TaskModuleState.myTasksUnsub();
    TaskModuleState.myTasksUnsub = fb.db.collection('tasks').where('posterId', '==', uid).onSnapshot((snap) => {
      TaskModuleState.myTasks = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (window.EasyReferralNav && window.EasyReferralNav.getCurrentRoute() === 'my-tasks') renderMyTasks();
    }, () => {});
  }

  function detachMyTasksListener() {
    if (TaskModuleState.myTasksUnsub) { TaskModuleState.myTasksUnsub(); TaskModuleState.myTasksUnsub = null; }
  }

  function subscribeToWorkerSubmissionIds(uid) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !uid) return;
    if (TaskModuleState.workerSubmissionsUnsub) TaskModuleState.workerSubmissionsUnsub();
    TaskModuleState.workerSubmissionsUnsub = fb.db.collection('submissions').where('workerId', '==', uid).onSnapshot((snap) => {
      TaskModuleState.submittedTaskIds = new Set(snap.docs.map(d => d.data().taskId));
      if (window.EasyReferralNav && window.EasyReferralNav.getCurrentRoute() === 'explore') renderExploreTasks();
    }, () => {});
  }

  function detachWorkerSubmissionIds() {
    if (TaskModuleState.workerSubmissionsUnsub) { TaskModuleState.workerSubmissionsUnsub(); TaskModuleState.workerSubmissionsUnsub = null; }
  }

  // ============ CREATE TASK ============
  async function createReferralTask(formPayload) {
    const fb = window.EasyReferralFirebase;
    const state = window.EasyReferralApp.state;
    if (!state.user) { window.EasyReferralApp.showToast('Login karein.', 'warning'); return null; }

    const title = String(formPayload.title || '').trim();
    const description = String(formPayload.description || '').trim();
    const referralLink = String(formPayload.referralLink || '').trim();
    const requirements = String(formPayload.requirements || '').trim();
    const category = formPayload.category || 'Other';
    const instructions = String(formPayload.instructions || '').trim();
    const totalWorkers = Number(formPayload.totalWorkers);
    const workerRewardInput = Number(formPayload.posterRewardPerWorker);
    const screenshotFile = formPayload.screenshotFile || TaskModuleState.selectedTaskFile;
    const screenshotFile2 = formPayload.screenshotFile2 || TaskModuleState.selectedTaskFile2;
    const settings = TaskModuleState.platformSettings;
    

    if (title.length < 3 || title.length > 100) { window.EasyReferralApp.showToast('Task title must be between 3 and 100 characters.', 'warning'); return null; }
    if (description.length < 10 || description.length > 1000) { window.EasyReferralApp.showToast('Task description must be at least 10 characters.', 'warning'); return null; }
    if (!isValidReferralUrl(referralLink)) { window.EasyReferralApp.showToast('Enter a valid referral URL starting with https:// or http://.', 'warning'); return null; }
    if (requirements.length < 3 || requirements.length > 500) { window.EasyReferralApp.showToast('Specify task requirements.', 'warning'); return null; }
    if (!TASK_CATEGORIES.includes(category)) { window.EasyReferralApp.showToast('Select a valid task category.', 'warning'); return null; }
    if (!Number.isInteger(totalWorkers) || totalWorkers < settings.minWorkers || totalWorkers > settings.maxWorkers) { window.EasyReferralApp.showToast(`Total workers must be between ${settings.minWorkers} and ${settings.maxWorkers}.`, 'warning'); return null; }
    if (!Number.isInteger(workerRewardInput) || workerRewardInput < 1 || workerRewardInput > settings.maxWorkerReward) { window.EasyReferralApp.showToast(`Worker reward must be at least 1 and at most ${settings.maxWorkerReward} Diamonds.`, 'warning'); return null; }

    const imgErr = validateTaskScreenshot(screenshotFile);
    if (imgErr) { window.EasyReferralApp.showToast(imgErr, 'warning'); return null; }

    const budget = calculateTaskBudget(workerRewardInput, totalWorkers);
    if (budget.workerRewardPerTask < 1 || budget.totalHoldDiamonds <= 0) { window.EasyReferralApp.showToast('Invalid reward or budget calculation.', 'danger'); return null; }

    TaskModuleState.isCreating = true;
    window.EasyReferralApp.setLoading(true, 'Preparing screenshot & reserving Diamonds...');

    try {
      if (!screenshotFile || !screenshotFile2) {
  throw new Error('Dono Screenshots lagana zaroori hai!');
}
const taskScreenshotUrl = await compressTaskScreenshotToBase64(screenshotFile, 600, 0.5);
const taskScreenshotUrl2 = await compressTaskScreenshotToBase64(screenshotFile2, 600, 0.5);
if (taskScreenshotUrl.length > 900000 || taskScreenshotUrl2.length > 900000) {
  throw new Error('Screenshot is too large after compression. Please choose a smaller image.');
} 

      const uid = state.user.uid;
      const profile = state.profile || {};
      const walletRef = fb.db.collection('wallets').doc(uid);
      const taskRef = fb.db.collection('tasks').doc();
      const txRef = fb.db.collection('wallet_transactions').doc();
      const notifRef = fb.db.collection('notifications').doc();

      await fb.db.runTransaction(async (transaction) => {
        const walletSnap = await transaction.get(walletRef);
        if (!walletSnap.exists) throw new Error('Wallet not found for your account.');
        const walletData = walletSnap.data();
        const currentAvailable = Number(walletData.availableDiamonds || 0);
        const currentHeld = Number(walletData.heldDiamonds || 0);
        if (currentAvailable < budget.totalHoldDiamonds) {
          throw new Error(`Insufficient Available Diamonds. Required: ${budget.totalHoldDiamonds.toLocaleString('en-PK')} 💎, Available: ${currentAvailable.toLocaleString('en-PK')} 💎.`);
        }
        const nextAvailable = currentAvailable - budget.totalHoldDiamonds;
        const nextHeld = currentHeld + budget.totalHoldDiamonds;

        transaction.update(walletRef, {
          availableDiamonds: nextAvailable,
          heldDiamonds: nextHeld,
          updatedAt: fb.FieldValue.serverTimestamp()
        });

        transaction.set(taskRef, {
          taskId: taskRef.id,
          posterId: uid,
          posterName: profile.fullName || state.user.displayName || 'Poster',
          title,
          description,
          referralLink,
          requirements,
          category,
          instructions,
          taskScreenshotUrl,
          taskScreenshotUrl2,
          totalWorkers: budget.totalWorkers,
          completedWorkers: 0,
          posterRewardPerWorker: budget.posterRewardPerWorker,
          workerReward: budget.workerRewardPerTask,
          commissionPerTask: 0, // No commission on task completion
          totalBudgetDiamonds: budget.totalHoldDiamonds,
          remainingHeldDiamonds: budget.totalHoldDiamonds,
          status: 'active',
          createdAt: fb.FieldValue.serverTimestamp(),
          updatedAt: fb.FieldValue.serverTimestamp()
        });

        transaction.set(txRef, {
          transactionId: txRef.id,
          userId: uid,
          type: 'Task Hold',
          direction: 'hold',
          amount: budget.totalHoldDiamonds,
          balanceBefore: currentAvailable,
          balanceAfter: nextAvailable,
          heldAfter: nextHeld,
          referenceId: taskRef.id,
          status: 'completed',
          note: `Diamond hold for task "${title}" (${budget.totalWorkers} workers × ${budget.workerRewardPerTask} 💎, 0 completion fee)`,
          createdAt: fb.FieldValue.serverTimestamp()
        });

        transaction.set(notifRef, {
          userId: uid,
          title: 'Task Published',
          message: `Your task "${title}" is live and ${budget.totalHoldDiamonds.toLocaleString('en-PK')} Diamonds are held in escrow.`,
          type: 'task_published',
          referenceId: taskRef.id,
          read: false,
          createdAt: fb.FieldValue.serverTimestamp()
        });
      });

      if (TaskModuleState.selectedTaskPreviewUrl && TaskModuleState.selectedTaskPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(TaskModuleState.selectedTaskPreviewUrl);
      }
      TaskModuleState.selectedTaskFile = null;
      TaskModuleState.selectedTaskPreviewUrl = '';

      window.EasyReferralApp.showToast(`Task published! ${budget.totalHoldDiamonds.toLocaleString('en-PK')} 💎 moved to Held balance.`, 'success', 4500);
      window.EasyReferralNav.navigateTo('my-tasks');
      return taskRef.id;
    } catch (error) {
      console.error('Create task error:', error);
      window.EasyReferralApp.showToast(error.message || 'Unable to create task.', 'danger');
      return null;
    } finally {
      TaskModuleState.isCreating = false;
      window.EasyReferralApp.setLoading(false);
    }
  }

// ============ CANCEL / EXPIRE - VIA SECURE WORKER - REFUND WITH 10% COMMISSION ============
async function cancelOrExpireTask(taskId, nextStatus = 'cancelled') {
  const fb = window.EasyReferralFirebase;
  if (!fb || !taskId) throw new Error('Invalid task refund parameters.');
  if (nextStatus !== 'cancelled' && nextStatus !== 'expired') throw new Error('Task refund status must be cancelled or expired.');

  const user = fb.auth ? fb.auth.currentUser : null;
  if (!user) throw new Error('Pehle Login karo!');
  const idToken = await user.getIdToken(true);

  // WORKER URL - submissions.js wala hi URL yahan daalo
  //const WORKER_URL = window.WORKER_URL || "https://apna-worker-url.workers.dev";
  const WORKER_URL = "https://easyreferral-approve.almerajmedicalstore38.workers.dev";

  const res = await fetch(WORKER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken, taskId, action: 'cancelTask', nextStatus })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.error || 'Cancel fail');
  return { refundedDiamonds: data.refund, commissionDiamonds: data.commission, status: nextStatus };
}
  // ============ EXPLORE LIST ============
  function renderExploreTasks() {
    const container = document.getElementById('explore-content');
    if (!container) return;
    const state = window.EasyReferralApp.state;
    const activeCat = TaskModuleState.activeCategoryFilter;
    const query = TaskModuleState.searchQuery.trim().toLowerCase();
    const filteredTasks = TaskModuleState.exploreTasks.filter((task) => {
      const matchesCat = activeCat === 'ALL' || task.category === activeCat;
      if (!matchesCat) return false;
      if (!query) return true;
      const haystack = `${task.title || ''} ${task.description || ''} ${task.category || ''}`.toLowerCase();
      return haystack.includes(query);
    });
    const filterTabs = ['ALL', ...TASK_CATEGORIES];
    container.innerHTML = `
      <div class="wallet-stack">
        <div class="explore-toolbar">
          <div class="explore-search-row"><div class="search-input-wrap">
            <i class="fa-solid fa-magnifying-glass search-input-icon" aria-hidden="true"></i>
            <input type="search" id="explore-search-input" class="form-control search-input-field" placeholder="Search referral tasks by title or category..." value="${escapeHtml(TaskModuleState.searchQuery)}" />
          </div></div>
          <div class="filter-pills-row" role="tablist" aria-label="Filter tasks by category">
            ${filterTabs.map((cat) => `<button type="button" class="filter-pill ${activeCat === cat ? 'is-active' : ''}" data-task-cat="${escapeHtml(cat)}">${cat === 'ALL' ? 'All Categories' : escapeHtml(cat)}</button>`).join('')}
          </div>
        </div>
        ${filteredTasks.length === 0 ? `<div class="empty-state"><div class="empty-state-icon"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i></div><h2 class="empty-state-title">No Available Tasks Found</h2><p class="empty-state-text">Check back soon for new referral campaigns or create your own task.</p><button type="button" class="btn btn-primary btn-sm" data-navigate="create-task">Create a Task</button></div>`
        : `<div class="tasks-grid">${filteredTasks.map((task) => {
          const workerReward = Number(task.workerReward || 0);
          const totalWorkers = Number(task.totalWorkers || 0);
          const completedWorkers = Number(task.completedWorkers || 0);
          const alreadySubmitted = TaskModuleState.submittedTaskIds.has(task.id);
          const isOwnTask = Boolean(state.user && state.user.uid === task.posterId);
          return `<article class="task-card"><div><div class="task-card-header"><div><span class="badge badge-primary">${escapeHtml(task.category || 'Referral')}</span><h3 class="task-card-title">${escapeHtml(task.title || 'Untitled Task')}</h3></div><div class="task-reward-pill">${workerReward.toLocaleString('en-PK')} 💎</div></div><p class="task-card-desc" style="margin-top: 8px;">${escapeHtml(task.description || '')}</p></div><div><div class="task-metrics-strip"><span><i class="fa-solid fa-users" aria-hidden="true"></i> Required: <strong>${totalWorkers.toLocaleString('en-PK')}</strong></span><span><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Completed: <strong>${completedWorkers.toLocaleString('en-PK')}</strong></span>${isOwnTask ? '<span class="badge badge-info">Posted by You</span>' : alreadySubmitted ? '<span class="badge badge-success">Submitted</span>' : ''}</div><div class="task-card-footer" style="margin-top: 12px;"><span style="font-size:0.75rem;color:var(--color-text-muted);">Worker Reward Only (0% Fee)</span><button type="button" class="btn btn-primary btn-sm" data-view-task-id="${escapeHtml(task.id)}"><i class="fa-regular fa-eye" aria-hidden="true"></i><span>View Details</span></button></div></div></article>`;
        }).join('')}</div>`}
      </div>`;
    const searchInput = document.getElementById('explore-search-input');
    searchInput?.addEventListener('input', (e) => {
      TaskModuleState.searchQuery = e.target.value || '';
      renderExploreTasks();
      const nextInput = document.getElementById('explore-search-input');
      if (nextInput) { nextInput.focus(); const len = nextInput.value.length; nextInput.setSelectionRange(len, len); }
    });
    container.querySelectorAll('[data-task-cat]').forEach((btn) => {
      btn.addEventListener('click', () => { TaskModuleState.activeCategoryFilter = btn.getAttribute('data-task-cat') || 'ALL'; renderExploreTasks(); });
    });
    container.querySelectorAll('[data-view-task-id]').forEach((btn) => {
      btn.addEventListener('click', () => { const id = btn.getAttribute('data-view-task-id'); if (id) openTaskDetailModal(id); });
    });
  }
  function getTaskTime(t) {
  if (!t) return 0;
  if (typeof t.toDate === 'function') return t.toDate().getTime();
  if (t.seconds) return t.seconds * 1000;
  if (t._seconds) return t._seconds * 1000;
  return new Date(t).getTime() || 0;
}

  function renderMyTasks() {
    const container = document.getElementById('my-tasks-content');
    if (!container) return;
    TaskModuleState.myTasks.sort((a, b) => getTaskTime(b.createdAt) - getTaskTime(a.createdAt));
    if (!TaskModuleState.myTasks.length) {
      container.innerHTML = `<div class="empty-state"><h2 class="empty-state-title">No Tasks Yet</h2><p class="empty-state-text">Create your first task.</p><button type="button" class="btn btn-primary" data-navigate="create-task">Create a Task</button></div>`;
      return;
    }
    container.innerHTML = `<div class="tasks-grid">${TaskModuleState.myTasks.map((task) => {
      const workerReward = Number(task.workerReward || 0);
      return `<article class="task-card"><div><span class="badge badge-primary">${escapeHtml(task.category || 'Referral')}</span><h3 class="task-card-title">${escapeHtml(task.title || '')}</h3><p class="task-card-desc">${escapeHtml(task.description || '')}</p></div><div><div class="task-metrics-strip"><span>Required: <strong>${Number(task.totalWorkers || 0)}</strong></span><span>Completed: <strong>${Number(task.completedWorkers || 0)}</strong></span><span class="badge">${escapeHtml(task.status || '')}</span></div><div class="task-card-footer"><span>${workerReward.toLocaleString('en-PK')} 💎</span><button type="button" class="btn btn-primary btn-sm" data-view-task-id="${escapeHtml(task.id)}">View Details</button></div></div></article>`;
    }).join('')}</div>`;
    container.querySelectorAll('[data-view-task-id]').forEach((btn) => {
      btn.addEventListener('click', () => { const id = btn.getAttribute('data-view-task-id'); if (id) openTaskDetailModal(id); });
    });
  }

  // ============ CREATE VIEW ============
  function renderCreateTaskView() {
    const container = document.getElementById('create-task-content');
    if (!container) return;
    const state = window.EasyReferralApp.state;
    if (!state.user) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-icon"><i class="fa-solid fa-lock" aria-hidden="true"></i></div><h2 class="empty-state-title">Sign In to Create a Task</h2><p class="empty-state-text">Sign in to your account and load Diamonds into your wallet to publish a referral task.</p><button type="button" class="btn btn-primary" data-navigate="profile">Sign In / Register</button></div>`;
      return;
    }

    const defaultWorkers = 10;
    const defaultWorkerReward = 1;
    const budget = calculateTaskBudget(defaultWorkerReward, defaultWorkers);
    const available = Number(state.wallet?.availableDiamonds || state.profile?.availableDiamonds || 0);
    const hasEnough = available >= budget.totalHoldDiamonds;

    container.innerHTML = `
      <div class="task-create-layout"><div class="card"><h2 class="card-title">Campaign & Referral Details</h2>
      <p class="card-muted" style="margin-bottom: 16px;">Fill out all required fields below. Minimum worker reward is 1 Diamond with 0% completion fee. Cancelling a task deducts a 10% fee from remaining held Diamonds.</p>
      <form id="form-create-task" class="task-form-grid" novalidate>
        <div class="form-group"><label class="form-label" for="task-title">1. Task Title</label><input type="text" id="task-title" class="form-control" placeholder="e.g., Binance Referral" maxlength="100" required /></div>
        <div class="task-form-row-2">
          <div class="form-group"><label class="form-label" for="task-category">7. Task Category</label><select id="task-category" class="form-control" required>${TASK_CATEGORIES.map((cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`).join('')}</select></div>
          <div class="form-group"><label class="form-label" for="task-referral-link">3. Referral Link (URL)</label><input type="url" id="task-referral-link" class="form-control" placeholder="https://..." required /></div>
        </div>
        <div class="form-group"><label class="form-label" for="task-description">2. Task Description</label><textarea id="task-description" class="form-control" rows="3" placeholder="Describe what the worker must sign up for and complete..." maxlength="1000" required></textarea></div>
        <div class="form-group"><label class="form-label" for="task-requirements">4. Requirements</label><input type="text" id="task-requirements" class="form-control" placeholder="e.g., New users only. Complete KYC & provide account ID." maxlength="500" required /></div>
        <div class="task-form-row-2">
          <div class="form-group"><label class="form-label" for="task-total-workers">5. Total Required Workers</label><input type="number" id="task-total-workers" class="form-control" value="${defaultWorkers}" min="${TaskModuleState.platformSettings.minWorkers}" max="${TaskModuleState.platformSettings.maxWorkers}" step="1" required /></div>
          <div class="form-group"><label class="form-label" for="task-poster-reward">6. Worker Reward Per Task (Min 1 💎)</label><input type="number" id="task-poster-reward" class="form-control" value="${defaultWorkerReward}" min="1" max="${TaskModuleState.platformSettings.maxWorkerReward}" step="1" required /></div>
        </div>
        <div class="form-group">
          <label class="form-label">Task Reference Screenshot (JPG, PNG, WEBP — Max 5 MB)</label>
          <label for="task-screenshot-file" class="upload-dropzone">
            <i class="fa-solid fa-cloud-arrow-up" style="font-size:1.3rem;color:var(--color-primary);" aria-hidden="true"></i>
            <span id="task-file-label" style="font-size:0.875rem;font-weight:600;">
              ${escapeHtml(TaskModuleState.selectedTaskFile?.name || 'Tap to upload screenshot for workers')}
            </span>
          </label>
          <input type="file" id="task-screenshot-file" class="is-hidden" accept="image/jpeg,image/png,image/webp" />
          <div id="task-screenshot-preview-wrap">
            ${TaskModuleState.selectedTaskPreviewUrl ? `<img src="${escapeHtml(TaskModuleState.selectedTaskPreviewUrl)}" alt="Task screenshot preview" class="screenshot-preview-img" />` : ''}
          </div>
        </div>
        <div class="form-group"><label class="form-label" for="task-screenshot-file-2">7b. Task Screenshot 2 (Required)</label><label for="task-screenshot-file-2" class="upload-dropzone"><i class="fa-solid fa-cloud-arrow-up" style="font-size:1.3rem;color:var(--color-primary);" aria-hidden="true"></i><span id="task-file-label-2" style="font-size:0.875rem;font-weight:600;">${TaskModuleState.selectedTaskFile2 ? TaskModuleState.selectedTaskFile2.name : 'Tap to upload second screenshot for workers'}</span></label><input type="file" id="task-screenshot-file-2" class="is-hidden" accept="image/jpeg,image/png,image/webp" /><div id="task-screenshot-preview-wrap-2">${TaskModuleState.selectedTaskPreviewUrl2 ? `<img src="${escapeHtml(TaskModuleState.selectedTaskPreviewUrl2)}" alt="Task screenshot 2 preview" class="screenshot-preview-img" />` : ''}</div></div>
        <div class="form-group"><label class="form-label" for="task-instructions">8. Optional Instructions</label><textarea id="task-instructions" class="form-control" rows="2" placeholder="Optional extra tips..." maxlength="600"></textarea></div>
        <button type="submit" id="btn-publish-task" class="btn btn-primary btn-block" ${!hasEnough ? 'disabled' : ''}><i class="fa-solid fa-lock" aria-hidden="true"></i><span id="publish-task-btn-label">Publish Task & Hold ${budget.totalHoldDiamonds.toLocaleString('en-PK')} 💎</span></button>
      </form></div>
      <div class="budget-summary-card"><div><h2 class="budget-summary-title">Diamond Hold Summary</h2><p class="budget-summary-sub">Locked safely in escrow until submissions are verified. 0% fee on completion; 10% fee on cancel refund.</p></div>
      <div class="budget-breakdown-list">
        <div class="budget-line"><span>Total Required Workers</span><strong id="calc-workers">${budget.totalWorkers.toLocaleString('en-PK')}</strong></div>
        <div class="budget-line"><span>Worker Reward / Task (Min 1)</span><strong id="calc-worker-reward">${budget.workerRewardPerTask.toLocaleString('en-PK')} 💎</strong></div>
        <div class="budget-line"><span>Platform Fee on Completion</span><strong id="calc-commission">0 💎 (0%)</strong></div>
        <div class="budget-line"><span>Cancel / Refund Fee</span><strong>10% of Held</strong></div>
        <div class="budget-line budget-line-total"><span>Total Diamond Hold</span><span id="calc-total-hold">${budget.totalHoldDiamonds.toLocaleString('en-PK')} 💎</span></div>
      </div>
      <div id="calc-balance-banner" class="budget-balance-status ${hasEnough ? 'is-ok' : 'is-low'}"><span id="calc-balance-text">${hasEnough ? `Available Balance: ${available.toLocaleString('en-PK')} 💎 (Sufficient)` : `Insufficient Diamonds: Need ${budget.totalHoldDiamonds.toLocaleString('en-PK')} 💎, have ${available.toLocaleString('en-PK')} 💎.`}</span></div>
      ${!hasEnough ? `<button type="button" class="btn btn-white btn-sm" data-navigate="buy-diamonds"><span>Buy More Diamonds</span></button>` : ''}
      </div></div>`;

    const workersInput = document.getElementById('task-total-workers');
    const rewardInput = document.getElementById('task-poster-reward');
    const fileInput = document.getElementById('task-screenshot-file');

    fileInput?.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const err = validateTaskScreenshot(file);
      if (err) {
        window.EasyReferralApp.showToast(err, 'warning');
        return;
      }
      TaskModuleState.selectedTaskFile = file;
      if (TaskModuleState.selectedTaskPreviewUrl && TaskModuleState.selectedTaskPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(TaskModuleState.selectedTaskPreviewUrl);
      }
      TaskModuleState.selectedTaskPreviewUrl = URL.createObjectURL(file);

      const labelEl = document.getElementById('task-file-label');
      if (labelEl) labelEl.textContent = file.name;

      const wrap = document.getElementById('task-screenshot-preview-wrap');
      if (wrap) {
        wrap.innerHTML = `<img src="${escapeHtml(TaskModuleState.selectedTaskPreviewUrl)}" alt="Task screenshot preview" class="screenshot-preview-img" />`;
      }
    });
    const fileInput2 = document.getElementById('task-screenshot-file-2');
    
fileInput2?.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const err = validateTaskScreenshot(file);
  if (err) {
    window.EasyReferralApp.showToast(err, 'warning');
    return;
  }
  TaskModuleState.selectedTaskFile2 = file;
  if (TaskModuleState.selectedTaskPreviewUrl2 && TaskModuleState.selectedTaskPreviewUrl2.startsWith('blob:')) {
    URL.revokeObjectURL(TaskModuleState.selectedTaskPreviewUrl2);
  }
  TaskModuleState.selectedTaskPreviewUrl2 = URL.createObjectURL(file);
  const wrap2 = document.getElementById('task-screenshot-preview-wrap-2');
  if (wrap2) {
    wrap2.innerHTML = `<img src="${escapeHtml(TaskModuleState.selectedTaskPreviewUrl2)}" alt="Task screenshot 2 preview" class="screenshot-preview-img" />`;
  }
      const label2 = document.getElementById('task-file-label-2');
    if (label2) label2.textContent = file.name;
});

    const refreshBudgetCalculator = () => {
      const calc = calculateTaskBudget(rewardInput?.value, workersInput?.value);
      const currentAvailable = Number(window.EasyReferralApp.state.wallet?.availableDiamonds || window.EasyReferralApp.state.profile?.availableDiamonds || 0);
      const enough = calc.totalHoldDiamonds > 0 && currentAvailable >= calc.totalHoldDiamonds;
      const elWorkers = document.getElementById('calc-workers');
      const elWorkerReward = document.getElementById('calc-worker-reward');
      const elComm = document.getElementById('calc-commission');
      const elHold = document.getElementById('calc-total-hold');
      const elBtn = document.getElementById('btn-publish-task');
      const elBtnLabel = document.getElementById('publish-task-btn-label');
      const elBanner = document.getElementById('calc-balance-banner');
      const elBannerText = document.getElementById('calc-balance-text');
      if (elWorkers) elWorkers.textContent = calc.totalWorkers.toLocaleString('en-PK');
      if (elWorkerReward) elWorkerReward.textContent = `${calc.workerRewardPerTask.toLocaleString('en-PK')} 💎`;
      if (elComm) elComm.textContent = '0 💎 (0%)';
      if (elHold) elHold.textContent = `${calc.totalHoldDiamonds.toLocaleString('en-PK')} 💎`;
      if (elBtn) elBtn.disabled = !enough;
      if (elBtnLabel) elBtnLabel.textContent = `Publish Task & Hold ${calc.totalHoldDiamonds.toLocaleString('en-PK')} 💎`;
      if (elBanner) elBanner.className = `budget-balance-status ${enough ? 'is-ok' : 'is-low'}`;
      if (elBannerText) elBannerText.textContent = enough ? `Available Balance: ${currentAvailable.toLocaleString('en-PK')} 💎 (Sufficient)` : `Insufficient Diamonds: Need ${calc.totalHoldDiamonds.toLocaleString('en-PK')} 💎, have ${currentAvailable.toLocaleString('en-PK')} 💎.`;
    };

    workersInput?.addEventListener('input', refreshBudgetCalculator);
    rewardInput?.addEventListener('input', refreshBudgetCalculator);

    document.getElementById('form-create-task')?.addEventListener('submit', (e) => {
      e.preventDefault();
      createReferralTask({
        title: document.getElementById('task-title')?.value,
        category: document.getElementById('task-category')?.value,
        referralLink: document.getElementById('task-referral-link')?.value,
        description: document.getElementById('task-description')?.value,
        requirements: document.getElementById('task-requirements')?.value,
        totalWorkers: document.getElementById('task-total-workers')?.value,
        posterRewardPerWorker: document.getElementById('task-poster-reward')?.value,
        instructions: document.getElementById('task-instructions')?.value,
        screenshotFile: TaskModuleState.selectedTaskFile
      });
    });
  }

  // ============ DETAIL MODAL ============
  function openTaskDetailModal(taskId) {
    const task = TaskModuleState.exploreTasks.find((t) => t.id === taskId) || TaskModuleState.myTasks.find((t) => t.id === taskId);
    if (!task) { window.EasyReferralApp.showToast('Task details not found.', 'warning'); return; }
    const state = window.EasyReferralApp.state;
    const isOwnTask = Boolean(state.user && state.user.uid === task.posterId);
    const alreadySubmitted = TaskModuleState.submittedTaskIds.has(task.id);
    const workerReward = Number(task.workerReward || 0);
    const safeUrl = isValidReferralUrl(task.referralLink) ? task.referralLink : '#';
    const screenshotSrc = task.taskScreenshotUrl || task.screenshotUrl || '';
    const screenshotSrc2 = task.taskScreenshotUrl2 || task.screenshotUrl2 || '';

    const html = `
      <div class="task-detail-stack">
        <div class="task-detail-reward-banner"><div>
          <span class="badge badge-primary">${escapeHtml(task.category || 'Referral')}</span>
          <div style="font-size:0.8125rem;color:var(--color-text-muted);margin-top:6px;">Workers: <strong>${Number(task.completedWorkers || 0)} / ${Number(task.totalWorkers || 0)}</strong> completed</div>
        </div><div style="text-align:right;"><div style="font-size:0.75rem;font-weight:700;color:var(--color-text-muted);">YOUR REWARD</div><div style="font-family:var(--font-heading);font-size:1.25rem;font-weight:800;color:var(--color-primary);">${workerReward.toLocaleString('en-PK')} 💎</div></div></div>
        <div><div class="task-detail-block-title">Description</div><div class="task-detail-text">${escapeHtml(task.description || '')}</div></div>
        <div><div class="task-detail-block-title">Requirements</div><div class="task-detail-text">${escapeHtml(task.requirements || 'Follow all referral steps accurately.')}</div></div>
        ${screenshotSrc ? `<div><div class="task-detail-block-title">Task Screenshot</div><img src="${escapeHtml(screenshotSrc)}" alt="${escapeHtml(task.title || 'Task screenshot')}" class="screenshot-preview-img" onclick="window.openImageViewer(this.src)" style=style="width:100%;max-width:100%;height:auto;object-fit:contain;display:block;border-radius:12px;cursor:zoom-in" /></div>` : ''}
        ${screenshotSrc2 ? `<div><div class="task-detail-block-title">Task Screenshot 2</div><img src="${escapeHtml(screenshotSrc2)}" alt="${escapeHtml(task.title || 'Task screenshot')}" class="screenshot-preview-img" onclick="window.openImageViewer(this.src)" style="width:100%;max-width:100%;height:auto;object-fit:contain;display:block;border-radius:12px;cursor:zoom-in" /></div>` : ''}
        ${task.instructions ? `<div><div class="task-detail-block-title">Additional Instructions</div><div class="task-detail-text">${escapeHtml(task.instructions)}</div></div>` : ''}
        <div><div class="task-detail-block-title">Referral Link</div><div class="referral-link-box"><a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--color-primary);font-weight:600;">${escapeHtml(task.referralLink || '')}</a><button type="button" class="btn btn-ghost btn-sm" id="btn-modal-copy-link"><i class="fa-regular fa-copy" aria-hidden="true"></i><span>Copy Referral Link</span></button></div></div>
      </div>`;

    let actionButtonHtml = '';
    if (!state.user) {
      actionButtonHtml = `<button type="button" class="btn btn-primary" id="btn-modal-signin-to-submit">Sign In to Submit Completion</button>`;
    } else if (isOwnTask) {
      if (task.status === 'active') {
        const remainingSlots = Math.max(0, Number(task.totalWorkers || 0) - Number(task.completedWorkers || 0));
        const eligibleHeld = Math.min(Number(task.remainingHeldDiamonds || 0), remainingSlots * Number(task.posterRewardPerWorker || task.workerReward || 0));
        const { refundDiamonds } = calculateCancelRefundSplit(eligibleHeld);
        actionButtonHtml = `<button type="button" class="btn btn-danger" id="btn-modal-cancel-task" style="flex:1;min-width:0;white-space:normal;font-size:13px;line-height:1.3;padding:10px 12px;text-align:center"><i class="fa-solid fa-ban" aria-hidden="true"></i><span>Cancel Task - Refund ${Number(refundDiamonds).toFixed(2).replace(/\.00$/, '')}💎 (10% Fee)</span></button>`;
      } else {
        actionButtonHtml = `<span class="badge badge-info" style="flex:1;min-width:0;white-space:normal;text-align:center;padding:10px 12px;line-height:1.3">Your Posted Task - ${escapeHtml(task.status)}</span>`;
        
      }
    } else if (alreadySubmitted) {
      actionButtonHtml = `<span class="badge badge-success"><i class="fa-solid fa-check"></i> Already Submitted</span>`;
    } else {
      actionButtonHtml = `<button type="button" class="btn btn-primary" id="btn-modal-submit-completion"><i class="fa-solid fa-upload" aria-hidden="true"></i><span>Submit Completion</span></button>`;
    }

    window.EasyReferralApp.openDetailModal({
      title: task.title || 'Task Details',
      html,
      footerHtml: `<div style="display:flex;gap:10px;width:100%;align-items:center;box-sizing:border-box"><button type="button" class="btn btn-secondary" data-action="close-detail-modal" style="flex:0 0 auto;white-space:nowrap;padding-left:18px;padding-right:18px">Close</button><div style="flex:1;min-width:0;display:flex">${actionButtonHtml}</div></div>`
    });

    document.getElementById('btn-modal-copy-link')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(task.referralLink || ''); window.EasyReferralApp.showToast('Referral link copied!', 'success'); }
      catch (_) { window.EasyReferralApp.showToast('Copy link from the box above.', 'info'); }
    });
    document.getElementById('btn-modal-signin-to-submit')?.addEventListener('click', () => {
      window.EasyReferralApp.closeDetailModal();
      window.EasyReferralNav.navigateTo('profile');
    });
    document.getElementById('btn-modal-submit-completion')?.addEventListener('click', () => {
      window.EasyReferralApp.closeDetailModal();
      if (typeof window.EasyReferralSubmissions?.openSubmissionModal === 'function') {
        window.EasyReferralSubmissions.openSubmissionModal(task.id);
      } else {
        window.EasyReferralApp.showToast('Task submission form activates in Phase 7.', 'info');
      }
    });
    document.getElementById('btn-modal-cancel-task')?.addEventListener('click', async () => {
      const remainingSlots = Math.max(0, Number(task.totalWorkers || 0) - Number(task.completedWorkers || 0));
      const eligibleHeld = Math.min(Number(task.remainingHeldDiamonds || 0), remainingSlots * Number(task.posterRewardPerWorker || task.workerReward || 0));
      const { refundDiamonds, commissionDiamonds } = calculateCancelRefundSplit(eligibleHeld);
      if (!confirm(`Task cancel karein? ${Number(refundDiamonds).toFixed(2).replace(/\.00$/, '')} 💎 wapas Available me aayenge (${commissionDiamonds.toLocaleString('en-PK')} 💎 10% cancel fee cut hogi). Jo workers complete ho chuke hain unke diamonds wapas nahi milenge.`)) return;
      try {
        window.EasyReferralApp.setLoading(true, 'Cancelling task & refunding...');
        const result = await cancelOrExpireTask(task.id, 'cancelled');
        window.EasyReferralApp.closeDetailModal();
        window.EasyReferralApp.showToast(`Task cancelled! ${Number(result.refundedDiamonds || 0).toLocaleString('en-PK')} 💎 refund ho gaye (${Number(result.commissionDiamonds || 0).toLocaleString('en-PK')} 💎 10% fee).`, 'success', 4500);
      } catch (e) {
        window.EasyReferralApp.showToast(e.message || 'Cancel nahi hua.', 'danger');
      } finally {
        window.EasyReferralApp.setLoading(false);
      }
    });
  }

  function initTasksModule() {
    subscribeToPlatformSettings();
    loadExploreTasks();
    document.addEventListener('easyreferral:auth-changed', (event) => {
      const user = event.detail && event.detail.user;
      if (user) { subscribeToMyTasks(user.uid); subscribeToWorkerSubmissionIds(user.uid); }
      else { detachMyTasksListener(); detachWorkerSubmissionIds(); }
      if (window.EasyReferralNav.getCurrentRoute() === 'create-task') renderCreateTaskView();
      if (window.EasyReferralNav.getCurrentRoute() === 'explore') renderExploreTasks();
    });
    document.addEventListener('easyreferral:wallet-updated', () => {
      if (window.EasyReferralNav.getCurrentRoute() === 'create-task') renderCreateTaskView();
    });
    window.EasyReferralNav.onRouteChange((route) => {
      if (route === 'create-task') renderCreateTaskView();
      if (route === 'explore') renderExploreTasks();
      if (route === 'my-tasks') renderMyTasks();
    });
    if (window.EasyReferralNav.getCurrentRoute() === 'create-task') renderCreateTaskView();
    else if (window.EasyReferralNav.getCurrentRoute() === 'explore') renderExploreTasks();
    else if (window.EasyReferralNav.getCurrentRoute() === 'my-tasks') renderMyTasks();
  }

  window.EasyReferralTasks = {
    TASK_CATEGORIES, calculateTaskBudget, calculateCancelRefundSplit, createReferralTask, cancelOrExpireTask,
    loadExploreTasks, renderExploreTasks, renderMyTasks, openTaskDetailModal,
    getMyTasks: () => [...TaskModuleState.myTasks],
    getExploreTasks: () => [...TaskModuleState.exploreTasks],
    renderCreateTaskView, initTasksModule
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTasksModule);
  } else {
    initTasksModule();
  }
})();

// IMAGE VIEWER - Task Screenshot Zoom
window.openImageViewer = function(src) {
  let old = document.getElementById('imageViewerModal');
  if (old) old.remove();
  const div = document.createElement('div');
  div.id = 'imageViewerModal';
  div.innerHTML = `
    <div onclick="window.closeImageViewer()" style="position:fixed;inset:0;background:rgba(0,0,0,0.92);z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:12px">
      <button onclick="window.closeImageViewer()" style="position:absolute;top:12px;right:12px;background:#fff;border:none;width:38px;height:38px;border-radius:50%;font-size:20px;cursor:pointer">✕</button>
      <div style="color:#fff;font-size:13px;margin-bottom:8px">Tap karke Zoom In / Out karo</div>
      <img id="viewerImg" src="${src}" onclick="event.stopPropagation();window.toggleViewerZoom()" style="max-width:100%;max-height:82vh;object-fit:contain;border-radius:10px;transition:transform .2s;cursor:zoom-in" />
      <div style="color:#ccc;font-size:12px;margin-top:8px">Dobara Tap karo to wapas chhota ho jayega</div>
    </div>`;
  document.body.appendChild(div);
  document.body.style.overflow = 'hidden';
};
window.closeImageViewer = function() {
  const m = document.getElementById('imageViewerModal');
  if (m) m.remove();
  document.body.style.overflow = '';
};
window.toggleViewerZoom = function() {
  const img = document.getElementById('viewerImg');
  if (!img) return;
  const zoomed = img.dataset.zoomed === '1';
  if (zoomed) {
    img.style.transform = 'scale(1)';
    img.style.cursor = 'zoom-in';
    img.dataset.zoomed = '0';
  } else {
    img.style.transform = 'scale(2.2)';
    img.style.cursor = 'zoom-out';
    img.dataset.zoomed = '1';
  }
};
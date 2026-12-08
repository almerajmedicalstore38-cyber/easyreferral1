(function () {
  'use strict';

  const SUBMISSION_STATUSES = [
    'Pending',
    'Approved by Poster',
    'Rejected by Poster',
    'Under Dispute',
    'Approved by Admin',
    'Rejected by Admin',
    'Paid'
  ];

  const MAX_PROOF_BYTES = 5 * 1024 * 1024; // 5 MB
  const ALLOWED_PROOF_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

  const SubmissionState = {
    activeTaskForModal: null,
    selectedFile: null,
    previewUrl: '',
    selectedFile2: null,
    previewUrl2: '',
    workerSubmissions: [],
    posterTaskSubmissions: [],
    activeReviewTaskId: null,
    activeStatusFilter: 'ALL',
    activeMyTasksTab: 'submissions', // 'submissions' | 'posted'
    workerSubUnsub: null,
    posterSubUnsub: null,
    isSubmitting: false,
    isReviewing: false
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDateTime(ts) {
    if (!ts) return 'Just now';
    const date = typeof ts.toDate === 'function' ? ts.toDate() : new Date(ts);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('en-PK', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function getErrorMessage(error, fallback = 'Failed to submit proof.') {
    if (!error) return fallback;
    if (typeof error === 'string') return error;
    if (typeof error.message === 'string' && error.message.trim()) {
      return error.message.trim();
    }
    if (typeof ProgressEvent !== 'undefined' && error instanceof ProgressEvent) {
      return 'Network or image processing error occurred. Please try another image.';
    }
    return fallback;
  }

  function compressImageToBase64(file, maxWidth = 800, quality = 0.7) {
    return new Promise((resolve, reject) => {
      if (!file) {
        reject(new Error('No screenshot file selected.'));
        return;
      }

      const reader = new FileReader();

      reader.onload = () => {
        const img = new Image();

        img.onload = () => {
          try {
            const width = img.naturalWidth || img.width || 1;
            const height = img.naturalHeight || img.height || 1;
            const scale = width > maxWidth ? maxWidth / width : 1;
            const targetW = Math.max(1, Math.round(width * scale));
            const targetH = Math.max(1, Math.round(height * scale));

            const canvas = document.createElement('canvas');
            canvas.width = targetW;
            canvas.height = targetH;

            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('Canvas context unavailable for image compression.'));
              return;
            }

            ctx.drawImage(img, 0, 0, targetW, targetH);
            const dataUrl = canvas.toDataURL('image/jpeg', quality);
            resolve(dataUrl);
          } catch (err) {
            reject(new Error(getErrorMessage(err, 'Failed to compress screenshot.')));
          }
        };

        img.onerror = () => {
          reject(new Error('Invalid or corrupted screenshot image.'));
        };

        img.src = reader.result;
      };

      reader.onerror = () => {
        reject(new Error('Failed to read screenshot file from device.'));
      };

      reader.readAsDataURL(file);
    });
  }

  function getSubmissionBadgeClass(status) {
    switch (status) {
      case 'Paid':
      case 'Approved by Admin':
        return 'badge-success';
      case 'Approved by Poster':
        return 'badge-info';
      case 'Under Dispute':
        return 'badge-warning';
      case 'Rejected by Poster':
      case 'Rejected by Admin':
        return 'badge-danger';
      case 'Pending':
      default:
        return 'badge-primary';
    }
  }

  function getTaskStatusBadgeClass(status) {
    switch (status) {
      case 'active':
        return 'badge-success';
      case 'completed':
        return 'badge-info';
      case 'cancelled':
      case 'expired':
        return 'badge-danger';
      default:
        return 'badge-warning';
    }
  }

  function validateProofFile(file) {
    if (!file) {
      return 'Please upload a completion screenshot (JPG, PNG, or WEBP).';
    }
    if (!ALLOWED_PROOF_TYPES.includes(file.type)) {
      return 'Unsupported file format. Upload a JPG, PNG, or WEBP image.';
    }
    if (file.size > MAX_PROOF_BYTES) {
      return 'Screenshot size must be 5 MB or less.';
    }
    return null;
  }

  function subscribeToWorkerSubmissions(uid) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !uid) return;

    if (typeof SubmissionState.workerSubUnsub === 'function') {
      SubmissionState.workerSubUnsub();
    }

    SubmissionState.workerSubUnsub = fb.db
      .collection('task_submissions')
      .where('workerId', '==', uid)
      .orderBy('createdAt', 'desc')
      .limit(100)
      .onSnapshot(
        (snap) => {
          SubmissionState.workerSubmissions = snap.docs.map((doc) => ({
            id: doc.id,
            ...doc.data()
          }));
          if (window.EasyReferralNav.getCurrentRoute() === 'my-tasks') {
            renderMyTasksView();
          }
        },
        (err) => console.error('Worker submissions listener error:', err)
      );
  }

  function detachWorkerSubmissions() {
    if (typeof SubmissionState.workerSubUnsub === 'function') {
      SubmissionState.workerSubUnsub();
      SubmissionState.workerSubUnsub = null;
    }
    SubmissionState.workerSubmissions = [];
  }

  function subscribeToPosterSubmissions(taskId){
  const posterUid = window.EasyReferralApp?.state?.user?.uid || window.EasyReferralFirebase?.auth?.currentUser?.uid;
if (!posterUid) return;
  
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !taskId) return;

    if (typeof SubmissionState.posterSubUnsub === 'function') {
      SubmissionState.posterSubUnsub();
    }

    SubmissionState.activeReviewTaskId = taskId;
    SubmissionState.posterSubUnsub = fb.db
      .collection('task_submissions')
      .where('taskId', '==', taskId)
      .where('posterId', '==', posterUid)
      .orderBy('createdAt', 'desc')
      .limit(100)
      .onSnapshot(
        (snap) => {
          SubmissionState.posterTaskSubmissions = snap.docs.map((doc) => ({
            id: doc.id,
            ...doc.data()
          }));
          if (SubmissionState.activeReviewTaskId === taskId) {
            renderPosterReviewModalContent(taskId);
          }
        },
        (err) => console.error('Poster submissions listener error:', err)
      );
  }

  function openProofImageModal(url, title) {
    if (!url) return;
    window.EasyReferralApp.openDetailModal({
      title: title || 'Submission Proof Screenshot',
      html: `
        <div style="text-align:center;">
          <img
            src="${escapeHtml(url)}"
            alt="${escapeHtml(title || 'Task proof screenshot')}"
            style="max-width:100%;max-height:65dvh;border-radius:12px;border:1px solid var(--color-border);"
          />
        </div>
      `
    });
  }

  function openSubmissionModal(taskId) {
    const state = window.EasyReferralApp.state;
    if (!state.user) {
      window.EasyReferralApp.showToast('Please sign in to submit task completion proof.', 'warning');
      window.EasyReferralNav.navigateTo('profile');
      return;
    }

    const exploreTasks = window.EasyReferralTasks ? window.EasyReferralTasks.getExploreTasks() : [];
    const task = exploreTasks.find((t) => t.id === taskId);
    if (!task) {
      window.EasyReferralApp.showToast('Task not found or no longer active.', 'warning');
      return;
    }

    if (task.posterId === state.user.uid) {
      window.EasyReferralApp.showToast('You cannot submit proof for your own task.', 'warning');
      return;
    }

    const deterministicId = `${task.id}_${state.user.uid}`;
    const alreadyExists = SubmissionState.workerSubmissions.some(
      (s) => s.id === deterministicId || s.taskId === task.id
    );
    if (alreadyExists) {
      window.EasyReferralApp.showToast('You have already submitted proof for this task.', 'warning');
      return;
    }

    SubmissionState.activeTaskForModal = task;
    SubmissionState.selectedFile = null;
    if (SubmissionState.previewUrl && SubmissionState.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(SubmissionState.previewUrl);
    }
      if (SubmissionState.previewUrl2 && SubmissionState.previewUrl2.startsWith('blob:')) { URL.revokeObjectURL(SubmissionState.previewUrl2); }
SubmissionState.selectedFile2 = null;
SubmissionState.previewUrl2 = '';
    
    SubmissionState.previewUrl = '';

    const html = `
      <form id="form-submit-task-proof" class="auth-form" novalidate>
        <div class="task-detail-reward-banner">
          <div>
            <div style="font-size:0.75rem;font-weight:700;color:var(--color-text-muted);">TASK</div>
            <div style="font-weight:800;">${escapeHtml(task.title)}</div>
          </div>
          <div style="text-align:right;">
            <div style="font-size:0.75rem;font-weight:700;color:var(--color-text-muted);">REWARD</div>
            <div style="font-family:var(--font-heading);font-weight:800;color:var(--color-primary);">
              ${Number(task.workerReward || 0).toLocaleString('en-PK')} 💎
            </div>
          </div>
        </div>

        <div class="form-group">
          <label class="form-label" for="sub-account-id">2. Username or Account ID</label>
          <input
            type="text"
            id="sub-account-id"
            class="form-control"
            placeholder="e.g., Referral username, UID, or registered account ID"
            maxlength="100"
            required
          />
        </div>

        <div class="form-group">
          <label class="form-label" for="sub-completion-details">3. Completion Details</label>
          <textarea
            id="sub-completion-details"
            class="form-control"
            rows="3"
            placeholder="Describe how you completed the referral requirements..."
            maxlength="800"
            required
          ></textarea>
        </div>

        <div class="form-group">
          <label class="form-label">1. Upload Screenshot (JPG, PNG, WEBP — Max 5 MB)</label>
          <label for="sub-screenshot-file" class="upload-dropzone">
            <i class="fa-solid fa-cloud-arrow-up" style="font-size:1.3rem;color:var(--color-primary);" aria-hidden="true"></i>
            <span id="sub-file-label" style="font-size:0.875rem;font-weight:600;">
              Tap to upload completion proof screenshot
            </span>
          </label>
          <input
            type="file"
            id="sub-screenshot-file"
            class="is-hidden"
            accept="image/jpeg,image/png,image/webp"
          />
          <div id="sub-preview-wrap"></div>
        </div>
        <div class="form-group"><label class="form-label" for="sub-screenshot-file-2">Proof Screenshot 2 (Required)</label><label for="sub-screenshot-file-2" class="upload-dropzone"><i class="fa-solid fa-cloud-arrow-up" style="font-size:1.3rem;color:var(--color-primary);" aria-hidden="true"></i><span id="sub-file-label-2" style="font-size:0.875rem;font-weight:600;">${SubmissionState.selectedFile2 ? SubmissionState.selectedFile2.name : 'Tap to upload second proof screenshot'}</span></label><input type="file" id="sub-screenshot-file-2" class="is-hidden" accept="image/jpeg,image/png,image/webp" /><div id="sub-preview-wrap-2">${SubmissionState.previewUrl2 ? `<img src="${escapeHtml(SubmissionState.previewUrl2)}" alt="Proof screenshot 2 preview" class="screenshot-preview-img" />` : ''}</div></div>

        <button type="submit" id="btn-submit-proof" class="btn btn-primary btn-block">
          <i class="fa-solid fa-paper-plane" aria-hidden="true"></i>
          <span>Submit Proof</span>
        </button>
      </form>
    `;

    window.EasyReferralApp.openDetailModal({
      title: 'Submit Task Completion',
      html,
      footerHtml: `<button type="button" class="btn btn-secondary" data-action="close-detail-modal">Cancel</button>`
    });

    const fileInput = document.getElementById('sub-screenshot-file');
    fileInput?.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const err = validateProofFile(file);
      if (err) {
        window.EasyReferralApp.showToast(err, 'warning');
        return;
      }
      SubmissionState.selectedFile = file;
      if (SubmissionState.previewUrl && SubmissionState.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(SubmissionState.previewUrl);
      }
      SubmissionState.previewUrl = URL.createObjectURL(file);

      const labelEl = document.getElementById('sub-file-label');
      if (labelEl) labelEl.textContent = file.name;

      const previewWrap = document.getElementById('sub-preview-wrap');
      if (previewWrap) {
        previewWrap.innerHTML = `<img src="${escapeHtml(SubmissionState.previewUrl)}" alt="Proof preview" class="screenshot-preview-img" />`;
      }
    });
    const fileInput2 = document.getElementById('sub-screenshot-file-2');
fileInput2?.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const err = validateProofFile(file);
  if (err) {
    window.EasyReferralApp.showToast(err, 'warning');
    return;
  }
  SubmissionState.selectedFile2 = file;
  if (SubmissionState.previewUrl2 && SubmissionState.previewUrl2.startsWith('blob:')) {
    URL.revokeObjectURL(SubmissionState.previewUrl2);
  }
  SubmissionState.previewUrl2 = URL.createObjectURL(file);
  const labelEl2 = document.getElementById('sub-file-label-2');
  if (labelEl2) labelEl2.textContent = file.name;
  const previewWrap2 = document.getElementById('sub-preview-wrap-2');
  if (previewWrap2) {
    previewWrap2.innerHTML = `<img src="${escapeHtml(SubmissionState.previewUrl2)}" alt="Proof screenshot 2 preview" class="screenshot-preview-img" />`;
  }
});

    document.getElementById('form-submit-task-proof')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const accountId = document.getElementById('sub-account-id')?.value || '';
      const details = document.getElementById('sub-completion-details')?.value || '';
      await submitTaskProof({
        taskId: task.id,
        accountOrUsername: accountId,
        completionDetails: details
      });
    });
  }

  async function submitTaskProof({ taskId, accountOrUsername, completionDetails }) {
    if (SubmissionState.isSubmitting) return;

    const fb = window.EasyReferralFirebase;
    const state = window.EasyReferralApp.state;

    if (!fb || !fb.isConfigured) {
      window.EasyReferralApp.showToast('Configure Firebase in js/firebase-config.js first.', 'warning');
      return;
    }
    if (!state.user) {
      window.EasyReferralApp.showToast('Please sign in first.', 'warning');
      return;
    }

    const cleanAccount = (accountOrUsername || '').trim();
    const cleanDetails = (completionDetails || '').trim();
    const file = SubmissionState.selectedFile;

    if (!cleanAccount || cleanAccount.length < 2 || cleanAccount.length > 100) {
      window.EasyReferralApp.showToast('Enter your referral username or account ID.', 'warning');
      return;
    }
    if (!cleanDetails || cleanDetails.length < 5 || cleanDetails.length > 800) {
      window.EasyReferralApp.showToast('Enter clear completion details (at least 5 characters).', 'warning');
      return;
    }
    const fileErr = validateProofFile(file);
    if (fileErr) {
      window.EasyReferralApp.showToast(fileErr, 'warning');
      return;
    }

    SubmissionState.isSubmitting = true;
    window.EasyReferralApp.setLoading(true, 'Preparing proof screenshot...');

    try {
      const workerId = state.user.uid;
      const submissionId = `${taskId}_${workerId}`;
      const submissionRef = fb.db.collection('task_submissions').doc(submissionId);
      const taskRef = fb.db.collection('tasks').doc(taskId);

      const [existingSubSnap, taskSnap] = await Promise.all([
        submissionRef.get(),
        taskRef.get()
      ]);

      if (existingSubSnap.exists) {
        window.EasyReferralApp.showToast('You have already submitted proof for this task.', 'warning');
        return;
      }
      if (!taskSnap.exists) {
        window.EasyReferralApp.showToast('Task not found.', 'danger');
        return;
      }

      const taskData = taskSnap.data();
      if (taskData.status !== 'active') {
        window.EasyReferralApp.showToast('This task is no longer accepting submissions.', 'warning');
        return;
      }
      if (taskData.posterId === workerId) {
        window.EasyReferralApp.showToast('Posters cannot submit proof on their own tasks.', 'warning');
        return;
      }
      if (Number(taskData.completedWorkers || 0) >= Number(taskData.totalWorkers || 0)) {
        window.EasyReferralApp.showToast('All required worker slots for this task are filled.', 'warning');
        return;
      }

     if (!SubmissionState.selectedFile2) { window.EasyReferralApp.showToast('Please upload second proof screenshot.', 'warning'); return; } 
      const screenshotUrl = await compressImageToBase64(file, 800, 0.7);
      if (screenshotUrl.length > 900000) {
        throw new Error('Compressed screenshot is too large for Firestore. Please choose a smaller image.');
      }
      const screenshotUrl2 = await compressImageToBase64(SubmissionState.selectedFile2, 800, 0.7);
if (screenshotUrl2.length > 900000) { throw new Error('Compressed second screenshot is too large for Firestore. Please choose a smaller image.'); }

      const profile = state.profile || {};
      const notifRef = fb.db.collection('notifications').doc();

      await fb.db.runTransaction(async (transaction) => {
        const freshSub = await transaction.get(submissionRef);
        if (freshSub.exists) {
          throw new Error('Duplicate submission detected for this task.');
        }

        const freshTask = await transaction.get(taskRef);
        if (!freshTask.exists || freshTask.data().status !== 'active') {
          throw new Error('Task is no longer active.');
        }

        const tData = freshTask.data();
        transaction.set(submissionRef, {
          submissionId,
          taskId,
          taskTitle: tData.title || 'Referral Task',
          posterId: tData.posterId,
          posterName: tData.posterName || 'Poster',
          workerId,
          workerName: profile.fullName || state.user.displayName || 'Worker',
          workerPhone: profile.phoneNumber || '',
          accountOrUsername: cleanAccount,
          completionDetails: cleanDetails,
          screenshotUrl,
          screenshotPath: null,
          screenshotUrl2,
          screenshotPath2: null,
          workerReward: Number(tData.workerReward || 0),
          posterRewardPerWorker: Number(tData.posterRewardPerWorker || 0),
          commissionPerTask: Number(tData.commissionPerTask || 0),
          status: 'Pending',
          rejectionReason: null,
          reviewedByPosterAt: null,
          paidAt: null,
          createdAt: fb.FieldValue.serverTimestamp(),
          updatedAt: fb.FieldValue.serverTimestamp()
        });

        transaction.set(notifRef, {
          userId: tData.posterId,
          title: 'New Worker Submission',
          message: `${profile.fullName || 'A worker'} submitted proof for "${tData.title || 'your task'}".`,
          type: 'new_submission',
          referenceId: submissionId,
          read: false,
          createdAt: fb.FieldValue.serverTimestamp()
        });
      });

      if (SubmissionState.previewUrl && SubmissionState.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(SubmissionState.previewUrl);
      }
      SubmissionState.selectedFile = null;
      SubmissionState.previewUrl = '';
      if (SubmissionState.previewUrl2 && SubmissionState.previewUrl2.startsWith('blob:')) { URL.revokeObjectURL(SubmissionState.previewUrl2); }
SubmissionState.selectedFile2 = null;
SubmissionState.previewUrl2 = '';

      window.EasyReferralApp.closeDetailModal();
      window.EasyReferralApp.showToast(
        'Completion proof submitted! Status: Pending poster review.',
        'success',
        4500
      );

      SubmissionState.activeMyTasksTab = 'submissions';
      window.EasyReferralNav.navigateTo('my-tasks');
    } catch (error) {
      console.error('Submit proof failed:', error);
      window.EasyReferralApp.showToast(getErrorMessage(error, 'Failed to submit proof.'), 'danger');
    } finally {
      SubmissionState.isSubmitting = false;
      window.EasyReferralApp.setLoading(false);
    }
  }

  const WORKER_URL = "https://easyreferral-approve.almerajmedicalstore38.workers.dev";

    async function callWorker(submissionId, action, reason = "") {
    const fb = window.EasyReferralFirebase;
    let user = fb.auth ? fb.auth.currentUser : null;
    if (!user && window.firebase && window.firebase.auth) user = window.firebase.auth().currentUser;
    if (!user) {
      window.EasyReferralApp.showToast('Pehle Login karo! - User nahi mila', 'warning');
      throw new Error('Not logged in - user null');
    }
    const idToken = await user.getIdToken(true);
    console.log('DEBUG TOKEN LENGTH:', idToken ? idToken.length : 'NO TOKEN');
    console.log('WORKER_URL CHECK:', WORKER_URL);
console.log('FETCH START HO RAHA HAI...');
    const res = await fetch(WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken, submissionId, action, rejectionReason: reason })
    });
    console.log('FETCH HO GAYA, STATUS:', res.status);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Worker error');
    return data;
  }

  async function approveSubmissionByPoster(submissionId) {
    if (SubmissionState.isReviewing) return;
    const state = window.EasyReferralApp.state;
    if (!state.user || !submissionId) return;
    SubmissionState.isReviewing = true;
    window.EasyReferralApp.setLoading(true, 'Approving submission & releasing Diamonds...');
    try {
      const data = await callWorker(submissionId, 'approve');
      window.EasyReferralApp.showToast('Submission approved and worker reward credited! ' + (data.reward ? data.reward + ' Diamonds' : ''), 'success');
    } catch (error) {
      console.error('Approve submission error:', error);
      window.EasyReferralApp.showToast(getErrorMessage(error, 'Failed to approve submission.'), 'danger');
    } finally {
      SubmissionState.isReviewing = false;
      window.EasyReferralApp.setLoading(false);
    }
  }

  async function rejectSubmissionByPoster(submissionId, rejectionReason) {
    if (SubmissionState.isReviewing) return;
    const state = window.EasyReferralApp.state;
    const cleanReason = (rejectionReason || '').trim();
    if (!state.user || !submissionId) return;
    if (!cleanReason || cleanReason.length < 3) {
      window.EasyReferralApp.showToast('Please enter a rejection reason (at least 3 characters).', 'warning');
      return;
    }
    SubmissionState.isReviewing = true;
    window.EasyReferralApp.setLoading(true, 'Recording rejection...');
    try {
      await callWorker(submissionId, 'reject', cleanReason);
      window.EasyReferralApp.showToast('Submission rejected and worker notified.', 'info');
    } catch (error) {
      console.error('Reject submission error:', error);
      window.EasyReferralApp.showToast(getErrorMessage(error, 'Failed to reject submission.'), 'danger');
    } finally {
      SubmissionState.isReviewing = false;
      window.EasyReferralApp.setLoading(false);
    }
  }

  function renderPosterReviewModalContent(taskId) {
    const bodyEl = document.getElementById('detail-modal-body');
    if (!bodyEl) return;

    const myTasks = window.EasyReferralTasks ? window.EasyReferralTasks.getMyTasks() : [];
    const task = myTasks.find((t) => t.id === taskId);
    const list = SubmissionState.posterTaskSubmissions;

    bodyEl.innerHTML = `
      <div class="wallet-stack">
        ${
          task
            ? `<div class="task-detail-reward-banner">
                <div>
                  <div style="font-weight:800;">${escapeHtml(task.title)}</div>
                  <div style="font-size:0.8125rem;color:var(--color-text-muted);margin-top:2px;">
                    Completed: <strong>${Number(task.completedWorkers || 0)} / ${Number(task.totalWorkers || 0)}</strong> • Held: <strong>${Number(task.remainingHeldDiamonds || 0).toLocaleString('en-PK')} 💎</strong>
                  </div>
                </div>
                <span class="badge ${getTaskStatusBadgeClass(task.status)}">${escapeHtml((task.status || 'active').toUpperCase())}</span>
              </div>`
            : ''
        }

        ${
          list.length === 0
            ? `<div class="empty-state" style="padding:24px 12px;">
                <div class="empty-state-icon"><i class="fa-regular fa-inbox" aria-hidden="true"></i></div>
                <h3 class="empty-state-title">No Submissions Yet</h3>
                <p class="empty-state-text">Worker completion proofs for this task will appear here for your review.</p>
              </div>`
            : `<div class="submissions-list">
                ${list
                  .map((sub) => {
                    const isPending = sub.status === 'Pending';
                    return `
                      <div class="submission-card">
                        <div class="submission-card-top">
                          <div>
                            <div class="submission-task-title">${escapeHtml(sub.workerName || 'Worker')}</div>
                            <div class="submission-meta-row" style="margin-top:4px;">
                              <span><strong>Account/ID:</strong> ${escapeHtml(sub.accountOrUsername || '—')}</span>
                              <span><strong>Submitted:</strong> ${escapeHtml(formatDateTime(sub.createdAt))}</span>
                            </div>
                          </div>
                          <span class="badge ${getSubmissionBadgeClass(sub.status)}">${escapeHtml(sub.status || 'Pending')}</span>
                        </div>

                        <div class="submission-details-box">${escapeHtml(sub.completionDetails || '')}</div>

                        ${
                          sub.rejectionReason
                            ? `<div class="submission-rejection-note">Rejection Reason: ${escapeHtml(sub.rejectionReason)}</div>`
                            : ''
                        }

                        <div class="submission-actions-row">
                          ${
                            sub.screenshotUrl
                              ? `<button
                                  type="button"
                                  class="btn btn-ghost btn-sm"
                                  data-open-proof-url="${escapeHtml(sub.screenshotUrl)}"
                                  data-open-proof-title="${escapeHtml((sub.workerName || 'Worker') + ' Proof')}"
                                >
                                  <i class="fa-regular fa-image" aria-hidden="true"></i>
                                  <span>View Screenshot</span>
                                </button>`
                              : ''
                          }
                          ${sub.screenshotUrl2 ? `<button type="button" class="btn btn-ghost btn-sm"data-open-proof-url="${escapeHtml(sub.screenshotUrl2)}" data-open-proof data-open-proof-title="${escapeHtml((sub.workerName || 'Worker') + ' Proof 2')}"><i class="fa-regular fa-image" aria-hidden="true"></i><span>View Screenshot 2</span></button>` : ''}
                        
                          ${
                            isPending
                              ? `<button
                                  type="button"
                                  class="btn btn-primary btn-sm"
                                  data-poster-approve-id="${escapeHtml(sub.id)}"
                                >
                                  <i class="fa-solid fa-check" aria-hidden="true"></i>
                                  <span>Approve</span>
                                </button>
                                <button
                                  type="button"
                                  class="btn btn-danger btn-sm"
                                  data-poster-toggle-reject="${escapeHtml(sub.id)}"
                                >
                                  <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                                  <span>Reject</span>
                                </button>`
                              : ''
                          }
                        </div>

                        ${
                          isPending
                            ? `<div id="reject-box-${escapeHtml(sub.id)}" class="poster-reject-box is-hidden">
                                <label class="form-label" for="reject-reason-${escapeHtml(sub.id)}">
                                  Rejection Reason (Required)
                                </label>
                                <input
                                  type="text"
                                  id="reject-reason-${escapeHtml(sub.id)}"
                                  class="form-control"
                                  placeholder="Explain why this submission is invalid..."
                                />
                                <div class="submission-actions-row">
                                  <button
                                    type="button"
                                    class="btn btn-danger btn-sm"
                                    data-poster-confirm-reject="${escapeHtml(sub.id)}"
                                  >
                                    Confirm Rejection
                                  </button>
                                  <button
                                    type="button"
                                    class="btn btn-ghost btn-sm"
                                    data-poster-cancel-reject="${escapeHtml(sub.id)}"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>`
                            : ''
                        }
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </div>
    `;

    bodyEl.querySelectorAll('[data-open-proof-url]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openProofImageModal(
          btn.getAttribute('data-open-proof-url'),
          btn.getAttribute('data-open-proof-title')
        );
      });
    });

    bodyEl.querySelectorAll('[data-poster-approve-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const subId = btn.getAttribute('data-poster-approve-id');
        if (subId) approveSubmissionByPoster(subId);
      });
    });

    bodyEl.querySelectorAll('[data-poster-toggle-reject]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const subId = btn.getAttribute('data-poster-toggle-reject');
        const box = document.getElementById(`reject-box-${subId}`);
        box?.classList.remove('is-hidden');
        document.getElementById(`reject-reason-${subId}`)?.focus();
      });
    });

    bodyEl.querySelectorAll('[data-poster-cancel-reject]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const subId = btn.getAttribute('data-poster-cancel-reject');
        document.getElementById(`reject-box-${subId}`)?.classList.add('is-hidden');
      });
    });

    bodyEl.querySelectorAll('[data-poster-confirm-reject]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const subId = btn.getAttribute('data-poster-confirm-reject');
        const reason = document.getElementById(`reject-reason-${subId}`)?.value || '';
        if (subId) rejectSubmissionByPoster(subId, reason);
      });
    });
  }

  function openPosterTaskReviewModal(taskId) {
    const myTasks = window.EasyReferralTasks ? window.EasyReferralTasks.getMyTasks() : [];
    const task = myTasks.find((t) => t.id === taskId);

    window.EasyReferralApp.openDetailModal({
      title: task ? `Review Submissions — ${task.title}` : 'Review Task Submissions',
      html: '<div class="empty-state" style="padding:20px;"><p class="empty-state-text">Loading submissions...</p></div>',
      footerHtml: `<button type="button" class="btn btn-secondary" data-action="close-detail-modal">Close</button>`
    });

    subscribeToPosterSubmissions(taskId);
  }

  function buildPosterTasksHtml(tasks) {
    if (!tasks || tasks.length === 0) {
      return `
        <div class="empty-state">
          <div class="empty-state-icon"><i class="fa-solid fa-bullhorn" aria-hidden="true"></i></div>
          <h3 class="empty-state-title">No Posted Tasks Yet</h3>
          <p class="empty-state-text">Create a referral task to reserve Diamonds and attract workers.</p>
          <button type="button" class="btn btn-primary btn-sm" data-navigate="create-task">Create Task</button>
        </div>
      `;
    }

    return `
      <div class="tasks-grid">
        ${tasks
          .map((t) => {
            const totalW = Number(t.totalWorkers || 0);
            const compW = Number(t.completedWorkers || 0);
            const canCancel = t.status === 'active' && compW < totalW;

            return `
              <article class="task-card">
                <div>
                  <div class="task-card-header">
                    <div>
                      <span class="badge badge-primary">${escapeHtml(t.category || 'Referral')}</span>
                      <h3 class="task-card-title">${escapeHtml(t.title || 'Untitled Task')}</h3>
                    </div>
                    <span class="badge ${getTaskStatusBadgeClass(t.status)}">${escapeHtml((t.status || 'active').toUpperCase())}</span>
                  </div>
                  <p class="task-card-desc" style="margin-top:8px;">${escapeHtml(t.description || '')}</p>
                </div>

                <div>
                  <div class="task-metrics-strip">
                    <span>Workers: <strong>${compW} / ${totalW}</strong></span>
                    <span>Held: <strong>${Number(t.remainingHeldDiamonds || 0).toLocaleString('en-PK', {minimumFractionDigits: 0, maximumFractionDigits: 2})} 💎</strong></span>
                    <span>Poster Reward: <strong>${Number(t.posterRewardPerWorker || 0).toLocaleString('en-PK')} 💎</strong></span>
                  </div>

                  <div class="task-card-footer" style="margin-top:12px;">
                    <button
                      type="button"
                      class="btn btn-primary btn-sm"
                      data-poster-review-task="${escapeHtml(t.id)}"
                    >
                      <i class="fa-solid fa-list-check" aria-hidden="true"></i>
                      <span>Review Submissions</span>
                    </button>

                    ${
                      canCancel
                        ? `<button
                            type="button"
                            class="btn btn-ghost btn-sm"
                            data-poster-cancel-task="${escapeHtml(t.id)}"
                          >
                            <i class="fa-solid fa-ban" aria-hidden="true"></i>
                            <span>Cancel &amp; Refund</span>
                          </button>`
                        : ''
                    }
                  </div>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderWorkerSubmissionsTab() {
    const filter = SubmissionState.activeStatusFilter;
    const filtered =
      filter === 'ALL'
        ? SubmissionState.workerSubmissions
        : SubmissionState.workerSubmissions.filter((sub) => sub.status === filter);

    const pills = ['ALL', ...SUBMISSION_STATUSES];

    return `
      <div class="wallet-stack">
        <div class="filter-pills-row" role="tablist" aria-label="Filter submissions by status">
          ${pills
            .map(
              (st) => `
              <button
                type="button"
                class="filter-pill ${filter === st ? 'is-active' : ''}"
                data-sub-filter="${escapeHtml(st)}"
              >
                ${st === 'ALL' ? 'All Submissions' : escapeHtml(st)}
              </button>
            `
            )
            .join('')}
        </div>

        ${
          filtered.length === 0
            ? `<div class="empty-state">
                <div class="empty-state-icon"><i class="fa-solid fa-file-circle-check" aria-hidden="true"></i></div>
                <h3 class="empty-state-title">No Submissions Found</h3>
                <p class="empty-state-text">Browse open referral tasks in Explore to submit completion proof and earn Diamonds.</p>
                <button type="button" class="btn btn-primary btn-sm" data-navigate="explore">
                  Explore Tasks
                </button>
              </div>`
            : `<div class="submissions-list">
                ${filtered
                  .map((sub) => {
                    const badgeCls = getSubmissionBadgeClass(sub.status);
                    const canDispute = sub.status === 'Rejected by Poster';
                    return `
                      <div class="submission-card">
                        <div class="submission-card-top">
                          <div>
                            <div class="submission-task-title">${escapeHtml(sub.taskTitle || 'Referral Task')}</div>
                            <div class="submission-meta-row" style="margin-top:4px;">
                              <span><strong>Account/ID:</strong> ${escapeHtml(sub.accountOrUsername || '—')}</span>
                              <span><strong>Reward:</strong> ${Number(sub.workerReward || 0).toLocaleString('en-PK')} 💎</span>
                              <span><strong>Submitted:</strong> ${escapeHtml(formatDateTime(sub.createdAt))}</span>
                            </div>
                          </div>
                          <span class="badge ${badgeCls}">${escapeHtml(sub.status || 'Pending')}</span>
                        </div>

                        <div class="submission-details-box">${escapeHtml(sub.completionDetails || '')}</div>

                        ${
                          sub.rejectionReason
                            ? `<div class="submission-rejection-note">
                                <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
                                Rejection Reason: ${escapeHtml(sub.rejectionReason)}
                              </div>`
                            : ''
                        }

                        <div class="submission-actions-row">
                          ${
                            sub.screenshotUrl
                              ? `<button
                                  type="button"
                                  class="btn btn-ghost btn-sm"
                                  data-open-proof-url="${escapeHtml(sub.screenshotUrl)}"
                                  data-open-proof-title="${escapeHtml(sub.taskTitle || 'Proof Screenshot')}"
                                >
                                  <i class="fa-regular fa-image" aria-hidden="true"></i>
                                  <span>View Proof</span>
                                </button>`
                              : ''
                          }
                          ${sub.screenshotUrl2 ? `<button type="button" class="btn btn-ghost btn-sm" data-url="${escapeHtml(sub.screenshotUrl2)}" data-open-proof data-open-proof-title="${escapeHtml((sub.taskTitle || 'Proof Screenshot') + ' 2')}"><i class="fa-regular fa-image" aria-hidden="true"></i><span>View Proof 2</span></button>` : ''}
                          ${
                            canDispute
                              ? `<button
                                  type="button"
                                  class="btn btn-secondary btn-sm"
                                  data-dispute-submission-id="${escapeHtml(sub.id)}"
                                >
                                  <i class="fa-solid fa-scale-balanced" aria-hidden="true"></i>
                                  <span>Raise Dispute</span>
                                </button>`
                              : ''
                          }
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </div>
    `;
  }

  function renderMyTasksView() {
    const container = document.getElementById('my-tasks-content');
    if (!container) return;

    const state = window.EasyReferralApp.state;
    if (!state.user) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i class="fa-solid fa-lock" aria-hidden="true"></i></div>
          <h2 class="empty-state-title">Sign In to View My Tasks</h2>
          <p class="empty-state-text">Sign in to track your worker submissions and manage your posted campaigns.</p>
          <button type="button" class="btn btn-primary" data-navigate="profile">
            Sign In / Register
          </button>
        </div>
      `;
      return;
    }

    const myPostedTasks = window.EasyReferralTasks ? window.EasyReferralTasks.getMyTasks() : [];
    const activeTab = SubmissionState.activeMyTasksTab;

    const bodyHtml =
      activeTab === 'posted' ? buildPosterTasksHtml(myPostedTasks) : renderWorkerSubmissionsTab();

    container.innerHTML = `
      <div class="wallet-stack">
        <div class="my-tasks-tabs" role="tablist">
          <button
            type="button"
            class="my-task-tab-btn ${activeTab === 'submissions' ? 'is-active' : ''}"
            data-mytasks-tab="submissions"
          >
            <i class="fa-solid fa-file-lines" aria-hidden="true"></i>
            <span>My Submissions (${SubmissionState.workerSubmissions.length})</span>
          </button>
          <button
            type="button"
            class="my-task-tab-btn ${activeTab === 'posted' ? 'is-active' : ''}"
            data-mytasks-tab="posted"
          >
            <i class="fa-solid fa-bullhorn" aria-hidden="true"></i>
            <span>My Posted Tasks (${myPostedTasks.length})</span>
          </button>
        </div>

        ${bodyHtml}
      </div>
    `;

    container.querySelectorAll('[data-mytasks-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        SubmissionState.activeMyTasksTab = btn.getAttribute('data-mytasks-tab') || 'submissions';
        renderMyTasksView();
      });
    });

    container.querySelectorAll('[data-sub-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        SubmissionState.activeStatusFilter = btn.getAttribute('data-sub-filter') || 'ALL';
        renderMyTasksView();
      });
    });

    container.querySelectorAll('[data-open-proof-url]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openProofImageModal(
          btn.getAttribute('data-open-proof-url'),
          btn.getAttribute('data-open-proof-title')
        );
      });
    });

    container.querySelectorAll('[data-poster-review-task]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tId = btn.getAttribute('data-poster-review-task');
        if (tId) openPosterTaskReviewModal(tId);
      });
    });

    container.querySelectorAll('[data-poster-cancel-task]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const tId = btn.getAttribute('data-poster-cancel-task');
        if (!tId || !window.EasyReferralTasks?.cancelOrExpireTask) return;
        window.EasyReferralApp.setLoading(true, 'Refunding remaining held Diamonds...');
        try {
          const res = await window.EasyReferralTasks.cancelOrExpireTask(tId, 'cancelled');
          window.EasyReferralApp.showToast(
            `Task cancelled. ${Number(res.refundedDiamonds || 0).toLocaleString('en-PK', {minimumFractionDigits: 0, maximumFractionDigits: 2})} 💎 refunded.`,
            'success'
          );
        } catch (err) {
          window.EasyReferralApp.showToast(getErrorMessage(err, 'Unable to cancel task.'), 'danger');
        } finally {
          window.EasyReferralApp.setLoading(false);
        }
      });
    });

    container.querySelectorAll('[data-dispute-submission-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const subId = btn.getAttribute('data-dispute-submission-id');
        if (typeof window.EasyReferralDisputes?.openDisputeModal === 'function') {
          window.EasyReferralDisputes.openDisputeModal(subId);
        } else {
          window.EasyReferralApp.showToast('Dispute form activates in Phase 10.', 'info');
        }
      });
    });
  }

  function initSubmissionsModule() {
    document.addEventListener('easyreferral:auth-changed', (event) => {
      const user = event.detail && event.detail.user;
      if (user) {
        subscribeToWorkerSubmissions(user.uid);
      } else {
        detachWorkerSubmissions();
      }
      if (window.EasyReferralNav.getCurrentRoute() === 'my-tasks') {
        renderMyTasksView();
      }
    });

    document.addEventListener('easyreferral:my-tasks-updated', () => {
      if (window.EasyReferralNav.getCurrentRoute() === 'my-tasks' && SubmissionState.activeMyTasksTab === 'posted') {
        renderMyTasksView();
      }
      if (SubmissionState.activeReviewTaskId) {
        renderPosterReviewModalContent(SubmissionState.activeReviewTaskId);
      }
    });

    window.EasyReferralNav.onRouteChange((route) => {
      if (route === 'my-tasks') {
        renderMyTasksView();
      }
    });

    if (window.EasyReferralNav.getCurrentRoute() === 'my-tasks') {
      renderMyTasksView();
    }
  }

  window.EasyReferralSubmissions = {
    SUBMISSION_STATUSES,
    openSubmissionModal,
    submitTaskProof,
    approveSubmissionByPoster,
    rejectSubmissionByPoster,
    openPosterTaskReviewModal,
    buildPosterTasksHtml,
    getWorkerSubmissions: () => [...SubmissionState.workerSubmissions],
    renderMyTasksView,
    initSubmissionsModule
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSubmissionsModule);
  } else {
    initSubmissionsModule();
  }
})();

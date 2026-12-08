(function () {
  'use strict';

  const MAX_DISPUTE_BYTES = 5 * 1024 * 1024;
  const ALLOWED_DISPUTE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

  const DisputeState = {
    userDisputes: [],
    taskMetaCache: {},
    selectedFile: null,
    previewUrl: '',
    disputesUnsub: null,
    isSubmitting: false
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

  function toMillis(ts) {
    if (!ts) return null;
    if (typeof ts.toMillis === 'function') return ts.toMillis();
    if (typeof ts.toDate === 'function') return ts.toDate().getTime();
    if (typeof ts === 'object' && typeof ts.seconds === 'number') {
      return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
    }
    const parsed = new Date(ts).getTime();
    return Number.isNaN(parsed) ? null : parsed;
  }

  function getDisputeBadgeClass(status) {
    switch (status) {
      case 'Resolved — Approved':
        return 'badge-success';
      case 'Resolved — Rejected':
        return 'badge-danger';
      case 'Open':
      default:
        return 'badge-warning';
    }
  }

  function isTaskCancelledStatus(rawStatus) {
    const normalized = String(rawStatus || '').trim().toLowerCase();
    return ['cancelled', 'canceled', 'deleted', 'inactive', 'closed'].includes(normalized);
  }

  function getCancelledAtMillis(taskData, fallbackSub) {
    return (
      toMillis(taskData?.cancelledAt) ??
      toMillis(taskData?.canceledAt) ??
      toMillis(taskData?.closedAt) ??
      toMillis(taskData?.updatedAt) ??
      toMillis(fallbackSub?.taskCancelledAt) ??
      toMillis(fallbackSub?.cancelledAt) ??
      null
    );
  }

  /**
   * Returns { allowed: boolean, reason: string }
   * - If task is NOT cancelled -> allowed = true
   * - If task IS cancelled and submission was created BEFORE or AT cancellation -> allowed = true
   * - If task IS cancelled and submission was created AFTER cancellation -> allowed = false
   */
  function evaluateDisputeEligibility(subData, taskData) {
    if (!taskData) {
      const fallbackStatus = subData?.taskStatus || '';
      if (!isTaskCancelledStatus(fallbackStatus)) {
        return { allowed: true, reason: '' };
      }
      const subTime = toMillis(subData?.createdAt) ?? toMillis(subData?.submittedAt);
      const cancelTime = getCancelledAtMillis(null, subData);
      if (subTime !== null && cancelTime !== null && subTime > cancelTime) {
        return {
          allowed: false,
          reason: 'Submission was made after the task was cancelled. Dispute is not allowed.'
        };
      }
      return { allowed: true, reason: '' };
    }

    if (!isTaskCancelledStatus(taskData.status)) {
      return { allowed: true, reason: '' };
    }

    const subTime = toMillis(subData?.createdAt) ?? toMillis(subData?.submittedAt);
    const cancelTime = getCancelledAtMillis(taskData, subData);

    // If cancellation timestamp exists and submission was sent strictly after cancellation -> blocked
    if (subTime !== null && cancelTime !== null) {
      if (subTime > cancelTime) {
        return {
          allowed: false,
          reason: 'Task was already cancelled before this submission was sent. Dispute is closed.'
        };
      }
      return { allowed: true, reason: '' };
    }

    // Fallback if task is cancelled and no createdAt/cancelledAt timestamp is available:
    // treat post-cancellation submission as blocked only if explicitly marked after cancel
    if (subData?.afterTaskCancelled === true) {
      return {
        allowed: false,
        reason: 'Task was cancelled before this submission. Dispute is closed.'
      };
    }

    return { allowed: true, reason: '' };
  }

  function getCachedTaskMeta(taskId, fallbackSub) {
    if (taskId && DisputeState.taskMetaCache[taskId]) {
      return DisputeState.taskMetaCache[taskId];
    }
    const exploreTasks = window.EasyReferralTasks?.getTasks ? window.EasyReferralTasks.getTasks() : [];
    const found = exploreTasks.find((t) => t.id === taskId);
    if (found) {
      DisputeState.taskMetaCache[taskId] = found;
      return found;
    }
    if (fallbackSub && (fallbackSub.taskStatus || fallbackSub.cancelledAt || fallbackSub.taskCancelledAt)) {
      return {
        id: taskId,
        status: fallbackSub.taskStatus || 'active',
        cancelledAt: fallbackSub.taskCancelledAt || fallbackSub.cancelledAt || null
      };
    }
    return null;
  }

  async function fetchFreshTaskMeta(taskId, fallbackSub) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !taskId) {
      return getCachedTaskMeta(taskId, fallbackSub);
    }

    try {
      const snap = await fb.db.collection('tasks').doc(taskId).get();
      if (!snap.exists) {
        const deletedMeta = { id: taskId, status: 'deleted', cancelledAt: null };
        DisputeState.taskMetaCache[taskId] = deletedMeta;
        return deletedMeta;
      }
      const meta = { id: snap.id, ...snap.data() };
      DisputeState.taskMetaCache[taskId] = meta;
      return meta;
    } catch (err) {
      console.error('Task metadata fetch failed:', err);
      return getCachedTaskMeta(taskId, fallbackSub);
    }
  }

  function validateDisputeFile(file) {
    if (!file) return null; // Optional proof screenshot
    if (!ALLOWED_DISPUTE_TYPES.includes(file.type)) {
      return 'Unsupported proof format. Upload JPG, PNG, or WEBP.';
    }
    if (file.size > MAX_DISPUTE_BYTES) {
      return 'Proof screenshot must be 5 MB or less.';
    }
    return null;
  }

  function subscribeToUserDisputes(uid) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !uid) return;

    if (typeof DisputeState.disputesUnsub === 'function') {
      DisputeState.disputesUnsub();
    }

    DisputeState.disputesUnsub = fb.db
      .collection('disputes')
      .where('workerId', '==', uid)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .onSnapshot(
        (snap) => {
          DisputeState.userDisputes = snap.docs.map((doc) => ({
            id: doc.id,
            ...doc.data()
          }));
          if (window.EasyReferralNav.getCurrentRoute() === 'support') {
            renderSupportDisputesView();
          }
        },
        (err) => console.error('User disputes listener error:', err)
      );
  }

  function detachDisputeListeners() {
    if (typeof DisputeState.disputesUnsub === 'function') {
      DisputeState.disputesUnsub();
      DisputeState.disputesUnsub = null;
    }
    DisputeState.userDisputes = [];
    DisputeState.taskMetaCache = {};
  }

  async function openDisputeModal(submissionId) {
    const state = window.EasyReferralApp.state;
    if (!state.user) {
      window.EasyReferralApp.showToast('Please sign in first.', 'warning');
      window.EasyReferralNav.navigateTo('profile');
      return;
    }

    const subs = window.EasyReferralSubmissions ? window.EasyReferralSubmissions.getWorkerSubmissions() : [];
    const sub = subs.find((s) => s.id === submissionId);
    if (!sub) {
      window.EasyReferralApp.showToast('Submission not found.', 'warning');
      return;
    }

    if (sub.status !== 'Rejected by Poster') {
      window.EasyReferralApp.showToast(
        'Disputes can only be raised on submissions marked "Rejected by Poster".',
        'warning'
      );
      return;
    }

    const taskMeta = await fetchFreshTaskMeta(sub.taskId, sub);
    const eligibility = evaluateDisputeEligibility(sub, taskMeta);
    if (!eligibility.allowed) {
      window.EasyReferralApp.showToast(eligibility.reason, 'warning', 4500);
      if (window.EasyReferralNav.getCurrentRoute() === 'support') {
        renderSupportDisputesView();
      }
      return;
    }

    DisputeState.selectedFile = null;
    if (DisputeState.previewUrl && DisputeState.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(DisputeState.previewUrl);
    }
    DisputeState.previewUrl = '';

    const html = `
      <form id="form-raise-dispute" class="auth-form" novalidate>
        <div class="task-detail-reward-banner">
          <div>
            <div style="font-size:0.75rem;font-weight:700;color:var(--color-text-muted);">TASK SUBMISSION</div>
            <div style="font-weight:800;">${escapeHtml(sub.taskTitle || 'Referral Task')}</div>
          </div>
          <span class="badge badge-danger">Rejected by Poster</span>
        </div>

        ${
          sub.rejectionReason
            ? `<div class="submission-rejection-note">Poster Rejection Reason: ${escapeHtml(sub.rejectionReason)}</div>`
            : ''
        }

        <div class="form-group">
          <label class="form-label" for="dispute-reason">1. Dispute Reason</label>
          <input
            type="text"
            id="dispute-reason"
            class="form-control"
            placeholder="e.g., Completed all referral steps & KYC validly"
            maxlength="140"
            required
          />
        </div>

        <div class="form-group">
          <label class="form-label" for="dispute-details">2. Supporting Details</label>
          <textarea
            id="dispute-details"
            class="form-control"
            rows="3"
            placeholder="Explain why your completion meets the poster's requirements..."
            maxlength="900"
            required
          ></textarea>
        </div>

        <div class="form-group">
          <label class="form-label">3. Additional Proof Screenshot (Optional — Max 5 MB)</label>
          <label for="dispute-proof-file" class="upload-dropzone">
            <i class="fa-solid fa-cloud-arrow-up" style="font-size:1.25rem;color:var(--color-primary);" aria-hidden="true"></i>
            <span id="dispute-file-label" style="font-size:0.875rem;font-weight:600;">
              Tap to attach extra screenshot (optional)
            </span>
          </label>
          <input
            type="file"
            id="dispute-proof-file"
            class="is-hidden"
            accept="image/jpeg,image/png,image/webp"
          />
          <div id="dispute-preview-wrap"></div>
        </div>

        <button type="submit" class="btn btn-primary btn-block">
          <i class="fa-solid fa-scale-balanced" aria-hidden="true"></i>
          <span>Submit Dispute for Admin Review</span>
        </button>
      </form>
    `;

    window.EasyReferralApp.openDetailModal({
      title: 'Raise Submission Dispute',
      html,
      footerHtml: `<button type="button" class="btn btn-secondary" data-action="close-detail-modal">Cancel</button>`
    });

    document.getElementById('dispute-proof-file')?.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const err = validateDisputeFile(file);
      if (err) {
        window.EasyReferralApp.showToast(err, 'warning');
        return;
      }
      DisputeState.selectedFile = file;
      if (DisputeState.previewUrl && DisputeState.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(DisputeState.previewUrl);
      }
      DisputeState.previewUrl = URL.createObjectURL(file);
      const labelEl = document.getElementById('dispute-file-label');
      if (labelEl) labelEl.textContent = file.name;
      const wrap = document.getElementById('dispute-preview-wrap');
      if (wrap) {
        wrap.innerHTML = `<img src="${escapeHtml(DisputeState.previewUrl)}" alt="Dispute proof preview" class="screenshot-preview-img" />`;
      }
    });

    document.getElementById('form-raise-dispute')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await raiseSubmissionDispute({
        submissionId: sub.id,
        reason: document.getElementById('dispute-reason')?.value || '',
        details: document.getElementById('dispute-details')?.value || ''
      });
    });
  }

  async function raiseSubmissionDispute({ submissionId, reason, details }) {
    if (DisputeState.isSubmitting) return;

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

    const cleanReason = (reason || '').trim();
    const cleanDetails = (details || '').trim();
    const file = DisputeState.selectedFile;

    if (!cleanReason || cleanReason.length < 3 || cleanReason.length > 140) {
      window.EasyReferralApp.showToast('Enter a clear dispute reason (at least 3 characters).', 'warning');
      return;
    }
    if (!cleanDetails || cleanDetails.length < 5 || cleanDetails.length > 900) {
      window.EasyReferralApp.showToast('Provide supporting details (at least 5 characters).', 'warning');
      return;
    }
    const fileErr = validateDisputeFile(file);
    if (fileErr) {
      window.EasyReferralApp.showToast(fileErr, 'warning');
      return;
    }

    DisputeState.isSubmitting = true;
    window.EasyReferralApp.setLoading(true, 'Filing dispute...');

    try {
      const workerId = state.user.uid;
      const subRef = fb.db.collection('task_submissions').doc(submissionId);
      const subSnap = await subRef.get();
      if (!subSnap.exists) {
        throw new Error('Submission not found.');
      }

      const sub = subSnap.data();
      if (sub.workerId !== workerId) {
        throw new Error('Only the worker who submitted this proof can dispute it.');
      }
      if (sub.status !== 'Rejected by Poster') {
        throw new Error(`Submission status is "${sub.status}" and cannot be disputed.`);
      }

      const taskRef = fb.db.collection('tasks').doc(sub.taskId);
      const taskSnap = await taskRef.get();
      const taskData = taskSnap.exists ? taskSnap.data() : null;
      const eligibility = evaluateDisputeEligibility(sub, taskData);
      if (!eligibility.allowed) {
        throw new Error(eligibility.reason);
      }

      const disputeRef = fb.db.collection('disputes').doc();
      const disputeId = disputeRef.id;
      let extraScreenshotUrl = null;
      let extraScreenshotPath = null;

      if (file) {
        extraScreenshotPath = null;
        extraScreenshotUrl = await new Promise((resolve, reject) => {
          const img = new Image();
          const reader = new FileReader();
          reader.onload = () => {
            img.onload = () => {
              const maxW = 900;
              const scale = Math.min(1, maxW / img.width);
              const canvas = document.createElement('canvas');
              canvas.width = img.width * scale;
              canvas.height = img.height * scale;
              canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
              resolve(canvas.toDataURL('image/jpeg', 0.7));
            };
            img.onerror = reject;
            img.src = reader.result;
          };
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
      }

      const notifRef = fb.db.collection('notifications').doc();

      await fb.db.runTransaction(async (transaction) => {
        const [freshSub, freshTask] = await Promise.all([
          transaction.get(subRef),
          transaction.get(taskRef)
        ]);

        if (!freshSub.exists || freshSub.data().status !== 'Rejected by Poster') {
          throw new Error('Submission is no longer eligible for dispute.');
        }

        const freshTaskData = freshTask.exists ? freshTask.data() : null;
        const freshCheck = evaluateDisputeEligibility(freshSub.data(), freshTaskData);
        if (!freshCheck.allowed) {
          throw new Error(freshCheck.reason);
        }

        transaction.update(subRef, {
          status: 'Under Dispute',
          disputeId,
          updatedAt: fb.FieldValue.serverTimestamp()
        });

        transaction.set(disputeRef, {
          disputeId,
          submissionId,
          taskId: sub.taskId,
          taskTitle: sub.taskTitle || 'Referral Task',
          posterId: sub.posterId,
          workerId,
          workerName: sub.workerName || state.user.displayName || 'Worker',
          accountOrUsername: sub.accountOrUsername || '',
          completionDetails: sub.completionDetails || '',
          originalScreenshotUrl: sub.screenshotUrl || null,
          posterRejectionReason: sub.rejectionReason || '',
          disputeReason: cleanReason,
          disputeDetails: cleanDetails,
          extraScreenshotUrl,
          extraScreenshotPath,
          workerReward: Number(sub.workerReward || 0),
          posterRewardPerWorker: Number(sub.posterRewardPerWorker || 0),
          commissionPerTask: Number(sub.commissionPerTask || 0),
          status: 'Open',
          adminNote: null,
          resolvedBy: null,
          resolvedAt: null,
          createdAt: fb.FieldValue.serverTimestamp(),
          updatedAt: fb.FieldValue.serverTimestamp()
        });

        transaction.set(notifRef, {
          userId: sub.posterId,
          title: 'Submission Dispute Opened',
          message: `${sub.workerName || 'A worker'} opened a dispute on "${sub.taskTitle || 'your task'}". An admin will review it.`,
          type: 'dispute_opened',
          referenceId: disputeId,
          read: false,
          createdAt: fb.FieldValue.serverTimestamp()
        });
      });

      if (DisputeState.previewUrl && DisputeState.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(DisputeState.previewUrl);
      }
      DisputeState.selectedFile = null;
      DisputeState.previewUrl = '';

      window.EasyReferralApp.closeDetailModal();
      window.EasyReferralApp.showToast('Dispute filed! Submission marked Under Dispute.', 'success', 4500);
      window.EasyReferralNav.navigateTo('support');
    } catch (error) {
      console.error('Raise dispute error:', error);
      window.EasyReferralApp.showToast(error.message || 'Failed to raise dispute.', 'danger');
    } finally {
      DisputeState.isSubmitting = false;
      window.EasyReferralApp.setLoading(false);
    }
  }

  /**
   * Admin Dispute Resolution:
   * When approving a dispute:
   * - Checks submission was not submitted after task cancellation.
   * - Deducts reward from poster's heldDiamonds first; if heldDiamonds is insufficient/empty
   *   (refunded), deducts remaining amount from poster's availableDiamonds (Main Wallet).
   * - Never mints or pulls Diamonds from the system.
   */
  async function resolveDisputeByAdmin(disputeId, decision, adminNote = '', adminUid = 'admin') {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !disputeId) {
      throw new Error('Invalid dispute resolution parameters.');
    }
    if (decision !== 'approve' && decision !== 'reject') {
      throw new Error('Decision must be approve or reject.');
    }

    const cleanNote = (adminNote || '').trim();
    const disputeRef = fb.db.collection('disputes').doc(disputeId);

    return fb.db.runTransaction(async (transaction) => {
      const disputeSnap = await transaction.get(disputeRef);
      if (!disputeSnap.exists) {
        throw new Error('Dispute not found.');
      }

      const dispute = disputeSnap.data();
      if (dispute.status !== 'Open') {
        throw new Error(`Dispute is already ${dispute.status}.`);
      }

      const subRef = fb.db.collection('task_submissions').doc(dispute.submissionId);
      const taskRef = fb.db.collection('tasks').doc(dispute.taskId);
      const posterWalletRef = fb.db.collection('wallets').doc(dispute.posterId);
      const workerWalletRef = fb.db.collection('wallets').doc(dispute.workerId);

      const [subSnap, taskSnap, posterWalletSnap, workerWalletSnap] = await Promise.all([
        transaction.get(subRef),
        transaction.get(taskRef),
        transaction.get(posterWalletRef),
        transaction.get(workerWalletRef)
      ]);

      if (!subSnap.exists || !taskSnap.exists) {
        throw new Error('Linked submission or task not found.');
      }

      const subData = subSnap.data();
      const task = taskSnap.data();

      if (decision === 'approve') {
        const eligibility = evaluateDisputeEligibility(subData, task);
        if (!eligibility.allowed) {
          throw new Error(eligibility.reason);
        }

        if (!posterWalletSnap.exists) {
          throw new Error('Poster wallet not found.');
        }

        const posterReward = Number(
          dispute.posterRewardPerWorker || task.posterRewardPerWorker || 0
        );
        const workerReward = Number(dispute.workerReward || task.workerReward || 0);
        const commission = Math.max(
          0,
          Number(dispute.commissionPerTask ?? posterReward - workerReward)
        );

        const pData = posterWalletSnap.data();
        const posterAvailable = Number(pData.availableDiamonds || 0);
        const posterHeld = Number(pData.heldDiamonds || 0);
        const posterSpent = Number(pData.spentDiamonds || 0);

        // 1. Take as much as possible from poster's heldDiamonds first
        const fromHeld = Math.min(posterHeld, posterReward);
        const shortfallFromHeld = Math.max(0, posterReward - fromHeld);

        // 2. If heldDiamonds was empty/refunded, take remaining from poster's Main Wallet (availableDiamonds)
        if (posterAvailable < shortfallFromHeld) {
          throw new Error(
            'Poster has insufficient Diamonds in Held and Main Wallet to cover this payout.'
          );
        }

        const fromMain = shortfallFromHeld;
        const nextPosterHeld = posterHeld - fromHeld;
        const nextPosterAvailable = posterAvailable - fromMain;
        const nextPosterSpent = posterSpent + posterReward;

        const wData = workerWalletSnap.exists ? workerWalletSnap.data() : {};
        const workerAvailable = Number(wData.availableDiamonds || 0);
        const workerHeld = Number(wData.heldDiamonds || 0);
        const workerEarned = Number(wData.earnedDiamonds || 0);
        const workerSpent = Number(wData.spentDiamonds || 0);

        const nextWorkerAvailable = workerAvailable + workerReward;
        const nextWorkerEarned = workerEarned + workerReward;

        const prevCompleted = Number(task.completedWorkers || 0);
        const totalWorkers = Number(task.totalWorkers || 0);
        const nextCompleted = prevCompleted + 1;
        const nextTaskStatus =
          isTaskCancelledStatus(task.status)
            ? task.status
            : nextCompleted >= totalWorkers
              ? 'completed'
              : task.status;
        const nextRemainingHeld = Math.max(
          0,
          Number(task.remainingHeldDiamonds || posterHeld) - fromHeld
        );

        transaction.update(posterWalletRef, {
          availableDiamonds: nextPosterAvailable,
          heldDiamonds: nextPosterHeld,
          spentDiamonds: nextPosterSpent,
          updatedAt: fb.FieldValue.serverTimestamp()
        });

        transaction.set(
          workerWalletRef,
          {
            userId: dispute.workerId,
            availableDiamonds: nextWorkerAvailable,
            heldDiamonds: workerHeld,
            earnedDiamonds: nextWorkerEarned,
            spentDiamonds: workerSpent,
            updatedAt: fb.FieldValue.serverTimestamp()
          },
          { merge: true }
        );

        transaction.update(taskRef, {
          completedWorkers: nextCompleted,
          remainingHeldDiamonds: nextRemainingHeld,
          status: nextTaskStatus,
          updatedAt: fb.FieldValue.serverTimestamp()
        });

        transaction.update(subRef, {
          status: 'Approved by Admin',
          payoutStatus: 'Paid',
          paidAt: fb.FieldValue.serverTimestamp(),
          updatedAt: fb.FieldValue.serverTimestamp()
        });

        transaction.update(disputeRef, {
          status: 'Resolved — Approved',
          adminNote:
            cleanNote ||
            (fromMain > 0
              ? `Approved for worker (${fromHeld} from Held, ${fromMain} from Poster Main Wallet).`
              : `Approved for worker (${fromHeld} from Held).`),
          resolvedBy: adminUid,
          resolvedAt: fb.FieldValue.serverTimestamp(),
          updatedAt: fb.FieldValue.serverTimestamp()
        });

        if (commission > 0) {
          const revRef = fb.db.collection('platform_revenue').doc();
          transaction.set(revRef, {
            revenueId: revRef.id,
            sourceType: 'dispute_task_commission',
            taskId: dispute.taskId,
            submissionId: dispute.submissionId,
            disputeId,
            posterId: dispute.posterId,
            workerId: dispute.workerId,
            commissionDiamonds: commission,
            createdAt: fb.FieldValue.serverTimestamp()
          });
        }

        const workerTxRef = fb.db.collection('wallet_transactions').doc();
        transaction.set(workerTxRef, {
          transactionId: workerTxRef.id,
          userId: dispute.workerId,
          type: 'Task Reward',
          direction: 'credit',
          amount: workerReward,
          balanceBefore: workerAvailable,
          balanceAfter: nextWorkerAvailable,
          referenceId: dispute.submissionId,
          status: 'completed',
          note: `Dispute approved by admin for "${dispute.taskTitle}"`,
          createdAt: fb.FieldValue.serverTimestamp()
        });

        const posterTxRef = fb.db.collection('wallet_transactions').doc();
        transaction.set(posterTxRef, {
          transactionId: posterTxRef.id,
          userId: dispute.posterId,
          type: 'Task Payout',
          direction: 'debit',
          amount: posterReward,
          balanceBefore: posterAvailable,
          balanceAfter: nextPosterAvailable,
          heldBefore: posterHeld,
          heldAfter: nextPosterHeld,
          referenceId: dispute.submissionId,
          status: 'completed',
          note:
            fromMain > 0
              ? `Dispute payout for "${dispute.taskTitle}" (${fromHeld} Held + ${fromMain} Main Wallet)`
              : `Escrow payout for "${dispute.taskTitle}" (${fromHeld} Held)`,
          createdAt: fb.FieldValue.serverTimestamp()
        });

        const n1 = fb.db.collection('notifications').doc();
        transaction.set(n1, {
          userId: dispute.workerId,
          title: 'Dispute Approved in Your Favor',
          message: `Admin approved your dispute for "${dispute.taskTitle}". +${workerReward.toLocaleString('en-PK')} Diamonds credited!`,
          type: 'dispute_approved',
          referenceId: disputeId,
          read: false,
          createdAt: fb.FieldValue.serverTimestamp()
        });

        const n2 = fb.db.collection('notifications').doc();
        transaction.set(n2, {
          userId: dispute.posterId,
          title: 'Dispute Resolved by Admin',
          message:
            fromMain > 0
              ? `Admin approved dispute on "${dispute.taskTitle}". ${fromHeld} Held 💎 and ${fromMain} Main Wallet 💎 paid to worker.`
              : `Admin approved dispute on "${dispute.taskTitle}". ${fromHeld} Held 💎 paid to worker.`,
          type: 'dispute_resolved_poster',
          referenceId: disputeId,
          read: false,
          createdAt: fb.FieldValue.serverTimestamp()
        });
      } else {
        transaction.update(subRef, {
          status: 'Rejected by Admin',
          rejectionReason: cleanNote || dispute.posterRejectionReason || 'Rejected after admin review.',
          updatedAt: fb.FieldValue.serverTimestamp()
        });

        transaction.update(disputeRef, {
          status: 'Resolved — Rejected',
          adminNote: cleanNote || 'Dispute rejected after admin review.',
          resolvedBy: adminUid,
          resolvedAt: fb.FieldValue.serverTimestamp(),
          updatedAt: fb.FieldValue.serverTimestamp()
        });

        const n1 = fb.db.collection('notifications').doc();
        transaction.set(n1, {
          userId: dispute.workerId,
          title: 'Dispute Rejected by Admin',
          message: `Your dispute on "${dispute.taskTitle}" was rejected.${cleanNote ? ' Note: ' + cleanNote : ''}`,
          type: 'dispute_rejected',
          referenceId: disputeId,
          read: false,
          createdAt: fb.FieldValue.serverTimestamp()
        });

        const n2 = fb.db.collection('notifications').doc();
        transaction.set(n2, {
          userId: dispute.posterId,
          title: 'Dispute Rejected by Admin',
          message: `The dispute on "${dispute.taskTitle}" was rejected. Your wallet balance remains untouched.`,
          type: 'dispute_rejected_poster',
          referenceId: disputeId,
          read: false,
          createdAt: fb.FieldValue.serverTimestamp()
        });
      }

      return { disputeId, decision };
    });
  }

  function renderSupportDisputesView() {
    const container = document.getElementById('support-content');
    if (!container) return;

    const state = window.EasyReferralApp.state;
    const subs = window.EasyReferralSubmissions ? window.EasyReferralSubmissions.getWorkerSubmissions() : [];
    const disputableSubs = subs.filter((s) => {
      if (s.status !== 'Rejected by Poster') return false;
      const taskMeta = getCachedTaskMeta(s.taskId, s);
      return evaluateDisputeEligibility(s, taskMeta).allowed;
    });

    container.innerHTML = `
      <div class="wallet-stack">
        <div class="card">
          <h2 class="card-title">Support &amp; Dispute Resolution</h2>
          <p class="card-muted" style="margin-top:4px;">
            Submissions sent <strong>before</strong> a task is cancelled remain eligible for dispute. Submissions sent <strong>after</strong> cancellation cannot be disputed. Approved payouts come from poster Held Diamonds first, then poster Main Wallet.
          </p>

          ${
            state.user && disputableSubs.length > 0
              ? `<div style="margin-top:14px;">
                  <div class="task-detail-block-title">Rejected Submissions Eligible for Dispute</div>
                  <div class="submission-actions-row" style="margin-top:6px;">
                    ${disputableSubs
                      .map(
                        (s) => `
                        <button
                          type="button"
                          class="btn btn-secondary btn-sm"
                          data-open-dispute-id="${escapeHtml(s.id)}"
                        >
                          <i class="fa-solid fa-scale-balanced" aria-hidden="true"></i>
                          <span>Dispute: ${escapeHtml(s.taskTitle || 'Task')}</span>
                        </button>
                      `
                      )
                      .join('')}
                  </div>
                </div>`
              : ''
          }
        </div>

        <div class="card">
          <div class="section-header-row">
            <h2 class="section-heading">My Disputes</h2>
            <span class="badge badge-primary">${DisputeState.userDisputes.length}</span>
          </div>

          ${
            !state.user
              ? `<div class="empty-state">
                  <p class="empty-state-text">Sign in to view or file submission disputes.</p>
                  <button type="button" class="btn btn-primary btn-sm" data-navigate="profile">Sign In</button>
                </div>`
              : DisputeState.userDisputes.length === 0
                ? `<div class="empty-state">
                    <div class="empty-state-icon"><i class="fa-solid fa-scale-balanced" aria-hidden="true"></i></div>
                    <h3 class="empty-state-title">No Disputes Filed</h3>
                    <p class="empty-state-text">Any disputes you open on eligible rejected submissions will appear here with admin resolution updates.</p>
                  </div>`
                : `<div class="submissions-list">
                    ${DisputeState.userDisputes
                      .map((d) => {
                        const badgeCls = getDisputeBadgeClass(d.status);
                        return `
                          <div class="submission-card">
                            <div class="submission-card-top">
                              <div>
                                <div class="submission-task-title">${escapeHtml(d.taskTitle || 'Referral Task')}</div>
                                <div class="submission-meta-row" style="margin-top:4px;">
                                  <span><strong>Reason:</strong> ${escapeHtml(d.disputeReason || '—')}</span>
                                  <span><strong>Filed:</strong> ${escapeHtml(formatDateTime(d.createdAt))}</span>
                                </div>
                              </div>
                              <span class="badge ${badgeCls}">${escapeHtml(d.status || 'Open')}</span>
                            </div>

                            <div class="submission-details-box">${escapeHtml(d.disputeDetails || '')}</div>

                            ${
                              d.adminNote
                                ? `<div class="dispute-resolution-note">Admin Note: ${escapeHtml(d.adminNote)}</div>`
                                : ''
                            }
                          </div>
                        `;
                      })
                      .join('')}
                  </div>`
          }
        </div>
      </div>
    `;

    container.querySelectorAll('[data-open-dispute-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-open-dispute-id');
        if (id) openDisputeModal(id);
      });
    });
  }

  function initDisputesModule() {
    document.addEventListener('easyreferral:auth-changed', (event) => {
      const user = event.detail && event.detail.user;
      if (user) {
        subscribeToUserDisputes(user.uid);
      } else {
        detachDisputeListeners();
      }
      if (window.EasyReferralNav.getCurrentRoute() === 'support') {
        renderSupportDisputesView();
      }
    });

    window.EasyReferralNav.onRouteChange((route) => {
      if (route === 'support') {
        renderSupportDisputesView();
      }
    });

    if (window.EasyReferralNav.getCurrentRoute() === 'support') {
      renderSupportDisputesView();
    }
  }

  window.EasyReferralDisputes = {
    isTaskCancelled: isTaskCancelledStatus,
    evaluateDisputeEligibility,
    openDisputeModal,
    raiseSubmissionDispute,
    resolveDisputeByAdmin,
    renderSupportDisputesView,
    initDisputesModule
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDisputesModule);
  } else {
    initDisputesModule();
  }
})();

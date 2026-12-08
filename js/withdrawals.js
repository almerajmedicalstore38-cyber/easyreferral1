(function () {
  'use strict';

  const WithdrawalState = {
    settings: {
      sellRatePkrPerDiamond: 1,
      minWithdrawalDiamonds: 100,
      maxWithdrawalDiamonds: 1000000,
      withdrawalFeePercent: 0,
      withdrawalInstructions:
        'Enter your active wallet account / number or crypto wallet address and registered account holder title. Diamonds are held during review and sent to your wallet upon admin approval.'
    },
    userWithdrawals: [],
    withdrawalsUnsub: null,
    settingsUnsub: null,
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

  function normalizeWalletAddress(raw) {
    const clean = String(raw || '').trim();
    if (!clean || clean.length < 5 || clean.length > 140) return null;
    const digits = clean.replace(/\D/g, '');
    if (/^03\d{9}$/.test(digits) && clean.replace(/[\s\-+]/g, '').length <= 13) {
      return digits;
    }
    if (/^923\d{9}$/.test(digits) && clean.replace(/[\s\-+]/g, '').length <= 13) {
      return '0' + digits.slice(2);
    }
    return clean;
  }

  function calculatePayoutPreview(diamondsQty) {
    const qty = Math.max(0, Math.floor(Number(diamondsQty || 0)));
    const rate = Number(WithdrawalState.settings.sellRatePkrPerDiamond || 1);
    const feePct = Math.max(0, Math.min(50, Number(WithdrawalState.settings.withdrawalFeePercent || 0)));

    const grossPkr = qty * rate;
    const feePkr = Math.round((grossPkr * feePct) / 100);
    const netPkr = Math.max(0, Math.round(grossPkr - feePkr));

    return { qty, rate, feePct, grossPkr, feePkr, netPkr };
  }

  function getWithdrawalBadgeClass(status) {
    switch (status) {
      case 'Paid':
      case 'Approved':
        return 'badge-success';
      case 'Rejected':
        return 'badge-danger';
      case 'Pending':
      default:
        return 'badge-warning';
    }
  }

  function subscribeToWithdrawalSettings() {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db) return;

    if (typeof WithdrawalState.settingsUnsub === 'function') {
      WithdrawalState.settingsUnsub();
    }

    WithdrawalState.settingsUnsub = fb.db
      .collection('app_settings')
      .doc('withdrawal')
      .onSnapshot(
        (docSnap) => {
          if (docSnap.exists) {
            const d = docSnap.data();
            WithdrawalState.settings = {
              sellRatePkrPerDiamond: Number(d.sellRatePkrPerDiamond || 1),
              minWithdrawalDiamonds: Number(d.minWithdrawalDiamonds || 100),
              maxWithdrawalDiamonds: Number(d.maxWithdrawalDiamonds || 1000000),
              withdrawalFeePercent: Number(d.withdrawalFeePercent || 0),
              withdrawalInstructions:
                d.withdrawalInstructions || WithdrawalState.settings.withdrawalInstructions
            };
            if (window.EasyReferralNav.getCurrentRoute() === 'sell-diamonds') {
              renderSellDiamondsView();
            }
          }
        },
        () => {}
      );
  }

  function subscribeToUserWithdrawals(uid) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !uid) return;

    if (typeof WithdrawalState.withdrawalsUnsub === 'function') {
      WithdrawalState.withdrawalsUnsub();
    }

    WithdrawalState.withdrawalsUnsub = fb.db
      .collection('withdrawal_requests')
      .where('userId', '==', uid)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .onSnapshot(
        (snap) => {
          WithdrawalState.userWithdrawals = snap.docs.map((doc) => ({
            id: doc.id,
            ...doc.data()
          }));
          if (window.EasyReferralNav.getCurrentRoute() === 'sell-diamonds') {
            renderSellDiamondsView();
          }
        },
        (err) => console.error('User withdrawals listener error:', err)
      );
  }

  function detachWithdrawalListeners() {
    if (typeof WithdrawalState.withdrawalsUnsub === 'function') {
      WithdrawalState.withdrawalsUnsub();
      WithdrawalState.withdrawalsUnsub = null;
    }
    WithdrawalState.userWithdrawals = [];
  }

  async function requestDiamondWithdrawal({
    diamondsInput,
    walletAccountInput,
    accountTitleInput
  }) {
    if (WithdrawalState.isSubmitting) return;

    const fb = window.EasyReferralFirebase;
    const state = window.EasyReferralApp.state;

    if (!fb || !fb.isConfigured) {
      window.EasyReferralApp.showToast('Configure Firebase in js/firebase-config.js first.', 'warning');
      return;
    }
    if (!state.user) {
      window.EasyReferralApp.showToast('Please sign in to sell Diamonds.', 'warning');
      window.EasyReferralNav.navigateTo('profile');
      return;
    }

    const qty = Number(diamondsInput);
    const settings = WithdrawalState.settings;
    const normalizedWallet = normalizeWalletAddress(walletAccountInput);
    const accountTitle = (accountTitleInput || '').trim();

    if (
      !Number.isInteger(qty) ||
      qty < settings.minWithdrawalDiamonds ||
      qty > settings.maxWithdrawalDiamonds
    ) {
      window.EasyReferralApp.showToast(
        `Enter a Diamond amount between ${settings.minWithdrawalDiamonds.toLocaleString('en-PK')} and ${settings.maxWithdrawalDiamonds.toLocaleString('en-PK')}.`,
        'warning'
      );
      return;
    }

    if (!normalizedWallet) {
      window.EasyReferralApp.showToast(
        'Enter a valid wallet number or wallet address.',
        'warning'
      );
      return;
    }

    if (!accountTitle || accountTitle.length < 2 || accountTitle.length > 80) {
      window.EasyReferralApp.showToast('Enter the wallet account holder name or label.', 'warning');
      return;
    }

    const payout = calculatePayoutPreview(qty);
    const uid = state.user.uid;
    const profile = state.profile || {};

    WithdrawalState.isSubmitting = true;
    window.EasyReferralApp.setLoading(true, 'Submitting withdrawal request...');

    try {
      const walletRef = fb.db.collection('wallets').doc(uid);
      const reqRef = fb.db.collection('withdrawal_requests').doc();
      const txRef = fb.db.collection('wallet_transactions').doc();
      const notifRef = fb.db.collection('notifications').doc();

      await fb.db.runTransaction(async (transaction) => {
        const walletSnap = await transaction.get(walletRef);
        if (!walletSnap.exists) {
          throw new Error('Wallet not found.');
        }

        const wData = walletSnap.data();
        const currentAvailable = Number(wData.availableDiamonds || 0);
        const currentHeld = Number(wData.heldDiamonds || 0);

        if (currentAvailable < qty) {
          throw new Error(
            `Insufficient Available Diamonds. Requested: ${qty.toLocaleString('en-PK')} 💎, Available: ${currentAvailable.toLocaleString('en-PK')} 💎.`
          );
        }

        const nextAvailable = currentAvailable - qty;
        const nextHeld = currentHeld + qty;

        transaction.update(walletRef, {
          availableDiamonds: nextAvailable,
          heldDiamonds: nextHeld,
          updatedAt: fb.FieldValue.serverTimestamp()
        });

        transaction.set(reqRef, {
          withdrawalId: reqRef.id,
          userId: uid,
          userName: profile.fullName || state.user.displayName || 'Member',
          diamondsAmount: qty,
          ratePkrPerDiamond: payout.rate,
          grossAmountPkr: payout.grossPkr,
          feePercent: payout.feePct,
          feeAmountPkr: payout.feePkr,
          payoutAmountPkr: payout.netPkr,
          paymentMethod: 'Wallet',
          walletAccount: normalizedWallet,
          accountTitle,
          status: 'Pending',
          rejectionReason: null,
          payoutTid: null,
          reviewedBy: null,
          reviewedAt: null,
          createdAt: fb.FieldValue.serverTimestamp(),
          updatedAt: fb.FieldValue.serverTimestamp()
        });

        transaction.set(txRef, {
          transactionId: txRef.id,
          userId: uid,
          type: 'Withdrawal Hold',
          direction: 'hold',
          amount: qty,
          amountPkr: payout.netPkr,
          balanceBefore: currentAvailable,
          balanceAfter: nextAvailable,
          heldAfter: nextHeld,
          referenceId: reqRef.id,
          status: 'pending',
          note: `Wallet withdrawal hold (${qty.toLocaleString('en-PK')} 💎 → ${window.EasyReferralApp.formatPKR(payout.netPkr)} to ${normalizedWallet})`,
          createdAt: fb.FieldValue.serverTimestamp()
        });

        transaction.set(notifRef, {
          userId: uid,
          title: 'Withdrawal Request Submitted',
          message: `Withdrawal request for ${qty.toLocaleString('en-PK')} Diamonds (${window.EasyReferralApp.formatPKR(payout.netPkr)}) to ${normalizedWallet} is now Pending admin review.`,
          type: 'withdrawal_pending',
          referenceId: reqRef.id,
          read: false,
          createdAt: fb.FieldValue.serverTimestamp()
        });
      });

      window.EasyReferralApp.showToast(
        `Withdrawal request submitted! ${qty.toLocaleString('en-PK')} 💎 moved to Held balance.`,
        'success',
        4500
      );
      renderSellDiamondsView();
    } catch (error) {
      console.error('Withdrawal request error:', error);
      window.EasyReferralApp.showToast(error.message || 'Failed to submit withdrawal.', 'danger');
    } finally {
      WithdrawalState.isSubmitting = false;
      window.EasyReferralApp.setLoading(false);
    }
  }

  async function approveWithdrawalRequest(withdrawalId, payoutTid = '', adminUid = 'admin') {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !withdrawalId) {
      throw new Error('Invalid withdrawal approval parameters.');
    }

    const reqRef = fb.db.collection('withdrawal_requests').doc(withdrawalId);
    const txRef = fb.db.collection('wallet_transactions').doc();
    const notifRef = fb.db.collection('notifications').doc();

    return fb.db.runTransaction(async (transaction) => {
      const reqSnap = await transaction.get(reqRef);
      if (!reqSnap.exists) {
        throw new Error('Withdrawal request not found.');
      }

      const req = reqSnap.data();
      if (req.status !== 'Pending') {
        throw new Error(`Withdrawal is already ${req.status}.`);
      }

      const targetUserId = req.userId;
      const qty = Number(req.diamondsAmount || 0);
      const walletRef = fb.db.collection('wallets').doc(targetUserId);
      const walletSnap = await transaction.get(walletRef);
      if (!walletSnap.exists) {
        throw new Error('User wallet not found.');
      }

      const wData = walletSnap.data();
      const currentAvailable = Number(wData.availableDiamonds || 0);
      const currentHeld = Number(wData.heldDiamonds || 0);
      const currentSpent = Number(wData.spentDiamonds || 0);

      if (currentHeld < qty) {
        throw new Error('Insufficient held Diamonds in user wallet to complete withdrawal.');
      }

      const nextHeld = currentHeld - qty;
      const nextSpent = currentSpent + qty;
      const targetWallet = req.walletAccount || req.jazzCashNumber || '';

      transaction.update(walletRef, {
        heldDiamonds: nextHeld,
        spentDiamonds: nextSpent,
        updatedAt: fb.FieldValue.serverTimestamp()
      });

      transaction.update(reqRef, {
        status: 'Paid',
        payoutTid: (payoutTid || '').trim() || null,
        rejectionReason: null,
        reviewedBy: adminUid || 'admin',
        reviewedAt: fb.FieldValue.serverTimestamp(),
        paidAt: fb.FieldValue.serverTimestamp(),
        updatedAt: fb.FieldValue.serverTimestamp()
      });

      transaction.set(txRef, {
        transactionId: txRef.id,
        userId: targetUserId,
        type: 'Withdrawal Paid',
        direction: 'debit',
        amount: qty,
        amountPkr: Number(req.payoutAmountPkr || 0),
        balanceBefore: currentAvailable,
        balanceAfter: currentAvailable,
        heldBefore: currentHeld,
        heldAfter: nextHeld,
        referenceId: withdrawalId,
        payoutTid: (payoutTid || '').trim() || null,
        status: 'completed',
        note: `Wallet payout sent (${qty.toLocaleString('en-PK')} 💎 → ${window.EasyReferralApp.formatPKR(req.payoutAmountPkr || 0)} to ${targetWallet})`,
        createdAt: fb.FieldValue.serverTimestamp()
      });

      transaction.set(notifRef, {
        userId: targetUserId,
        title: 'Withdrawal Paid',
        message: `Your withdrawal of ${qty.toLocaleString('en-PK')} Diamonds (${window.EasyReferralApp.formatPKR(req.payoutAmountPkr || 0)}) has been sent to Wallet ${targetWallet}.`,
        type: 'withdrawal_paid',
        referenceId: withdrawalId,
        read: false,
        createdAt: fb.FieldValue.serverTimestamp()
      });

      return { userId: targetUserId, diamondsAmount: qty };
    });
  }

  async function rejectWithdrawalRequest(withdrawalId, rejectionReason, adminUid = 'admin') {
    const fb = window.EasyReferralFirebase;
    const cleanReason = (rejectionReason || '').trim();
    if (!fb || !fb.db || !withdrawalId) {
      throw new Error('Invalid withdrawal rejection parameters.');
    }
    if (!cleanReason || cleanReason.length < 3) {
      throw new Error('A clear rejection reason is required.');
    }

    const reqRef = fb.db.collection('withdrawal_requests').doc(withdrawalId);
    const txRef = fb.db.collection('wallet_transactions').doc();
    const notifRef = fb.db.collection('notifications').doc();

    return fb.db.runTransaction(async (transaction) => {
      const reqSnap = await transaction.get(reqRef);
      if (!reqSnap.exists) {
        throw new Error('Withdrawal request not found.');
      }

      const req = reqSnap.data();
      if (req.status !== 'Pending') {
        throw new Error(`Withdrawal is already ${req.status}.`);
      }

      const targetUserId = req.userId;
      const qty = Number(req.diamondsAmount || 0);
      const walletRef = fb.db.collection('wallets').doc(targetUserId);
      const walletSnap = await transaction.get(walletRef);
      if (!walletSnap.exists) {
        throw new Error('User wallet not found.');
      }

      const wData = walletSnap.data();
      const currentAvailable = Number(wData.availableDiamonds || 0);
      const currentHeld = Number(wData.heldDiamonds || 0);

      const refundQty = Math.min(currentHeld, qty);
      const nextAvailable = currentAvailable + refundQty;
      const nextHeld = Math.max(0, currentHeld - refundQty);

      transaction.update(walletRef, {
        availableDiamonds: nextAvailable,
        heldDiamonds: nextHeld,
        updatedAt: fb.FieldValue.serverTimestamp()
      });

      transaction.update(reqRef, {
        status: 'Rejected',
        rejectionReason: cleanReason,
        reviewedBy: adminUid || 'admin',
        reviewedAt: fb.FieldValue.serverTimestamp(),
        updatedAt: fb.FieldValue.serverTimestamp()
      });

      transaction.set(txRef, {
        transactionId: txRef.id,
        userId: targetUserId,
        type: 'Withdrawal Refund',
        direction: 'release',
        amount: refundQty,
        balanceBefore: currentAvailable,
        balanceAfter: nextAvailable,
        heldBefore: currentHeld,
        heldAfter: nextHeld,
        referenceId: withdrawalId,
        status: 'completed',
        note: `Refunded ${refundQty.toLocaleString('en-PK')} 💎 from rejected withdrawal: ${cleanReason}`,
        createdAt: fb.FieldValue.serverTimestamp()
      });

      transaction.set(notifRef, {
        userId: targetUserId,
        title: 'Withdrawal Rejected',
        message: `Your withdrawal of ${qty.toLocaleString('en-PK')} Diamonds was rejected: ${cleanReason}. Diamonds have been returned to your Available balance.`,
        type: 'withdrawal_rejected',
        referenceId: withdrawalId,
        read: false,
        createdAt: fb.FieldValue.serverTimestamp()
      });

      return { userId: targetUserId, refundedDiamonds: refundQty, reason: cleanReason };
    });
  }

  function renderSellDiamondsView() {
    const container = document.getElementById('sell-diamonds-content');
    if (!container) return;

    const state = window.EasyReferralApp.state;
    if (!state.user) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i class="fa-solid fa-lock" aria-hidden="true"></i></div>
          <h2 class="empty-state-title">Sign In to Sell Diamonds</h2>
          <p class="empty-state-text">Sign in to withdraw your available Diamonds to your Wallet.</p>
          <button type="button" class="btn btn-primary" data-navigate="profile">
            Sign In / Register
          </button>
        </div>
      `;
      return;
    }

    const settings = WithdrawalState.settings;
    const available = Number(state.wallet.availableDiamonds || 0);
    const defaultQty = Math.min(
      available >= settings.minWithdrawalDiamonds ? available : settings.minWithdrawalDiamonds,
      Math.max(settings.minWithdrawalDiamonds, 200)
    );
    const preview = calculatePayoutPreview(defaultQty);
    const savedWallet = state.profile?.walletAccount || state.profile?.jazzCashNumber || '';
    const savedTitle = state.profile?.fullName || state.user.displayName || '';

    container.innerHTML = `
      <div class="purchase-layout">
        <!-- Left Column: Sell Diamonds Form -->
        <div class="wallet-stack">
          <div class="jazzcash-card">
            <div class="jazzcash-header">
              <div class="jazzcash-brand">
                <i class="fa-solid fa-wallet" aria-hidden="true"></i>
                <span>Wallet Payout Request</span>
              </div>
              <span class="badge badge-info">Escrow Protected</span>
            </div>
            <p class="jazzcash-instructions">${escapeHtml(settings.withdrawalInstructions)}</p>
            <div style="font-size:0.8125rem;color:#E5E7EB;">
              Available Balance: <strong>${window.EasyReferralApp.formatDiamonds(available)}</strong>
              (${window.EasyReferralApp.formatPKR(available * settings.sellRatePkrPerDiamond)})
            </div>
          </div>

          <div class="card">
            <h2 class="card-title">Withdraw Diamonds to Wallet</h2>
            <p class="card-muted" style="margin-bottom: 14px;">
              Rate: <strong>1 💎 = Rs. ${settings.sellRatePkrPerDiamond}</strong> • Min: <strong>${settings.minWithdrawalDiamonds.toLocaleString('en-PK')} 💎</strong>
              ${settings.withdrawalFeePercent > 0 ? ` • Fee: <strong>${settings.withdrawalFeePercent}%</strong>` : ''}
            </p>

            <form id="form-sell-diamonds" class="auth-form" novalidate>
              <div class="form-group">
                <label class="form-label" for="withdraw-diamonds-qty">Diamonds to Withdraw (💎)</label>
                <input
                  type="number"
                  id="withdraw-diamonds-qty"
                  class="form-control"
                  value="${defaultQty}"
                  min="${settings.minWithdrawalDiamonds}"
                  max="${Math.min(settings.maxWithdrawalDiamonds, Math.max(available, settings.minWithdrawalDiamonds))}"
                  step="1"
                  required
                />
              </div>

              <div class="payment-summary-box">
                <div class="payment-summary-row">
                  <span>Diamonds Selected</span>
                  <strong id="withdraw-summary-qty">${preview.qty.toLocaleString('en-PK')} 💎</strong>
                </div>
                <div class="payment-summary-row">
                  <span>Gross Value</span>
                  <span id="withdraw-summary-gross">${window.EasyReferralApp.formatPKR(preview.grossPkr)}</span>
                </div>
                ${
                  preview.feePct > 0
                    ? `<div class="payment-summary-row">
                        <span>Withdrawal Fee (${preview.feePct}%)</span>
                        <span id="withdraw-summary-fee">- ${window.EasyReferralApp.formatPKR(preview.feePkr)}</span>
                      </div>`
                    : ''
                }
                <div class="payment-summary-row payment-summary-total">
                  <span>Estimated Wallet Payout</span>
                  <span id="withdraw-summary-net">${window.EasyReferralApp.formatPKR(preview.netPkr)}</span>
                </div>
              </div>

              <div class="form-group">
                <label class="form-label" for="withdraw-wallet-account">Wallet Number or Address</label>
                <input
                  type="text"
                  id="withdraw-wallet-account"
                  class="form-control"
                  placeholder="Mobile wallet number or crypto wallet address"
                  value="${escapeHtml(savedWallet)}"
                  required
                />
              </div>

              <div class="form-group">
                <label class="form-label" for="withdraw-account-title">Wallet Account Title / Label</label>
                <input
                  type="text"
                  id="withdraw-account-title"
                  class="form-control"
                  placeholder="Account holder name or wallet label"
                  value="${escapeHtml(savedTitle)}"
                  required
                />
              </div>

              <button type="submit" class="btn btn-primary btn-block">
                <i class="fa-solid fa-money-bill-transfer" aria-hidden="true"></i>
                <span>Request Wallet Withdrawal</span>
              </button>
            </form>
          </div>
        </div>

        <!-- Right Column: User Withdrawal History -->
        <div class="card">
          <div class="section-header-row">
            <h2 class="section-heading">My Withdrawal Requests</h2>
            <span class="badge badge-primary">${WithdrawalState.userWithdrawals.length}</span>
          </div>

          ${
            WithdrawalState.userWithdrawals.length === 0
              ? `<div class="empty-state">
                  <div class="empty-state-icon"><i class="fa-solid fa-money-bills" aria-hidden="true"></i></div>
                  <h3 class="empty-state-title">No Withdrawals Yet</h3>
                  <p class="empty-state-text">Your wallet withdrawal requests and payout statuses will appear here.</p>
                </div>`
              : `<div class="purchase-history-list">
                  ${WithdrawalState.userWithdrawals
                    .map((item) => {
                      const badgeCls = getWithdrawalBadgeClass(item.status);
                      const displayWallet = item.walletAccount || item.jazzCashNumber || '—';
                      return `
                        <div class="purchase-item-card">
                          <div class="purchase-item-top">
                            <span class="purchase-item-amount">
                              ${Number(item.diamondsAmount || 0).toLocaleString('en-PK')} 💎 → ${window.EasyReferralApp.formatPKR(item.payoutAmountPkr || 0)}
                            </span>
                            <span class="badge ${badgeCls}">${escapeHtml(item.status || 'Pending')}</span>
                          </div>
                          <div class="purchase-item-meta">
                            <span><strong>Wallet:</strong> ${escapeHtml(displayWallet)}</span>
                            <span><strong>Title:</strong> ${escapeHtml(item.accountTitle || '—')}</span>
                            <span><strong>Date:</strong> ${escapeHtml(formatDateTime(item.createdAt))}</span>
                          </div>
                          ${
                            item.payoutTid
                              ? `<div style="font-size:0.8125rem;color:var(--color-success);font-weight:700;">
                                  Payout TID: ${escapeHtml(item.payoutTid)}
                                </div>`
                              : ''
                          }
                          ${
                            item.status === 'Rejected' && item.rejectionReason
                              ? `<div class="purchase-rejection-box">
                                  <i class="fa-solid fa-circle-xmark" aria-hidden="true"></i>
                                  Reason: ${escapeHtml(item.rejectionReason)}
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
      </div>
    `;

    const qtyInput = document.getElementById('withdraw-diamonds-qty');
    qtyInput?.addEventListener('input', () => {
      const calc = calculatePayoutPreview(qtyInput.value);
      const qEl = document.getElementById('withdraw-summary-qty');
      const gEl = document.getElementById('withdraw-summary-gross');
      const fEl = document.getElementById('withdraw-summary-fee');
      const nEl = document.getElementById('withdraw-summary-net');

      if (qEl) qEl.textContent = `${calc.qty.toLocaleString('en-PK')} 💎`;
      if (gEl) gEl.textContent = window.EasyReferralApp.formatPKR(calc.grossPkr);
      if (fEl) fEl.textContent = `- ${window.EasyReferralApp.formatPKR(calc.feePkr)}`;
      if (nEl) nEl.textContent = window.EasyReferralApp.formatPKR(calc.netPkr);
    });

    document.getElementById('form-sell-diamonds')?.addEventListener('submit', (e) => {
      e.preventDefault();
      requestDiamondWithdrawal({
        diamondsInput: document.getElementById('withdraw-diamonds-qty')?.value,
        walletAccountInput: document.getElementById('withdraw-wallet-account')?.value,
        accountTitleInput: document.getElementById('withdraw-account-title')?.value
      });
    });
  }

  function initWithdrawalsModule() {
    subscribeToWithdrawalSettings();

    document.addEventListener('easyreferral:auth-changed', (event) => {
      const user = event.detail && event.detail.user;
      if (user) {
        subscribeToUserWithdrawals(user.uid);
      } else {
        detachWithdrawalListeners();
      }
      if (window.EasyReferralNav.getCurrentRoute() === 'sell-diamonds') {
        renderSellDiamondsView();
      }
    });

    document.addEventListener('easyreferral:wallet-updated', () => {
      if (window.EasyReferralNav.getCurrentRoute() === 'sell-diamonds') {
        renderSellDiamondsView();
      }
    });

    window.EasyReferralNav.onRouteChange((route) => {
      if (route === 'sell-diamonds') {
        renderSellDiamondsView();
      }
    });

    if (window.EasyReferralNav.getCurrentRoute() === 'sell-diamonds') {
      renderSellDiamondsView();
    }
  }

  window.EasyReferralWithdrawals = {
    calculatePayoutPreview,
    requestDiamondWithdrawal,
    approveWithdrawalRequest,
    rejectWithdrawalRequest,
    renderSellDiamondsView,
    initWithdrawalsModule
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initWithdrawalsModule);
  } else {
    initWithdrawalsModule();
  }
})();

(function () {
  'use strict';

  const QueueState = {
    purchases: [],
    withdrawals: [],
    disputes: [],
    settings: {
      buy: {
        buyRatePkrPerDiamond: 1.5,
        minPurchaseDiamonds: 50,
        maxPurchaseDiamonds: 500000,
        jazzCashNumber: '03001234567',
        jazzCashAccountTitle: 'EasyReferral Official',
        paymentInstructions:
          'Send the exact PKR amount to our official JazzCash account above, then submit your Transaction ID (TID) and clear payment screenshot.'
      },
      withdrawal: {
        sellRatePkrPerDiamond: 1,
        minWithdrawalDiamonds: 100,
        maxWithdrawalDiamonds: 1000000,
        withdrawalFeePercent: 0,
        withdrawalInstructions:
          'Enter your active JazzCash mobile number (03XXXXXXXXX) and registered account holder title. Diamonds are held during review and sent to your JazzCash wallet upon admin approval.'
      },
      tasks: {
        platformCommissionPercent: 10,
        minWorkerReward: 10,
        minWorkersCount: 1,
        maxWorkersCount: 500
      }
    },
    purchaseFilter: 'Pending',
    withdrawalFilter: 'Pending',
    disputeFilter: 'Open',
    unsubs: []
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

  function openAdminImageModal(url, title) {
    if (!url) return;
    window.EasyReferralApp.openDetailModal({
      title: title || 'Verification Screenshot',
      html: `
        <div style="text-align:center;">
          <img
            src="${escapeHtml(url)}"
            alt="${escapeHtml(title || 'Screenshot')}"
            style="max-width:100%;max-height:65dvh;border-radius:12px;border:1px solid var(--color-border);"
          />
        </div>
      `
    });
  }

  function getPurchaseBadge(status) {
    if (status === 'Approved') return 'badge-success';
    if (status === 'Rejected') return 'badge-danger';
    return 'badge-warning';
  }

  function getWithdrawalBadge(status) {
    if (status === 'Paid' || status === 'Approved') return 'badge-success';
    if (status === 'Rejected') return 'badge-danger';
    return 'badge-warning';
  }

  function getDisputeBadge(status) {
    if (status === 'Resolved — Approved') return 'badge-success';
    if (status === 'Resolved — Rejected') return 'badge-danger';
    return 'badge-warning';
  }

  function detachQueueListeners() {
    QueueState.unsubs.forEach((fn) => {
      if (typeof fn === 'function') fn();
    });
    QueueState.unsubs = [];
    QueueState.purchases = [];
    QueueState.withdrawals = [];
    QueueState.disputes = [];
  }

  function subscribeToAdminQueues() {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !window.EasyReferralAdmin?.isCurrentUserAdmin()) return;

    detachQueueListeners();

    const u1 = fb.db
      .collection('diamond_purchases')
      .orderBy('createdAt', 'desc')
      .limit(100)
      .onSnapshot(
        (snap) => {
          QueueState.purchases = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          if (
            window.EasyReferralNav.getCurrentRoute() === 'admin' &&
            window.EasyReferralAdmin.getActiveTab() === 'purchases'
          ) {
            window.EasyReferralAdmin.renderAdminView();
          }
        },
        (err) => console.error('Admin purchases queue error:', err)
      );

    const u2 = fb.db
      .collection('withdrawal_requests')
      .orderBy('createdAt', 'desc')
      .limit(100)
      .onSnapshot(
        (snap) => {
          QueueState.withdrawals = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          if (
            window.EasyReferralNav.getCurrentRoute() === 'admin' &&
            window.EasyReferralAdmin.getActiveTab() === 'withdrawals'
          ) {
            window.EasyReferralAdmin.renderAdminView();
          }
        },
        (err) => console.error('Admin withdrawals queue error:', err)
      );

    const u3 = fb.db
      .collection('disputes')
      .orderBy('createdAt', 'desc')
      .limit(100)
      .onSnapshot(
        (snap) => {
          QueueState.disputes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          if (
            window.EasyReferralNav.getCurrentRoute() === 'admin' &&
            window.EasyReferralAdmin.getActiveTab() === 'disputes'
          ) {
            window.EasyReferralAdmin.renderAdminView();
          }
        },
        (err) => console.error('Admin disputes queue error:', err)
      );

    const u4 = fb.db
      .collection('app_settings')
      .doc('buy_diamonds')
      .onSnapshot((doc) => {
        if (doc.exists) {
          const d = doc.data();
          QueueState.settings.buy = {
            buyRatePkrPerDiamond: Number(d.buyRatePkrPerDiamond ?? QueueState.settings.buy.buyRatePkrPerDiamond),
            minPurchaseDiamonds: Number(d.minPurchaseDiamonds ?? QueueState.settings.buy.minPurchaseDiamonds),
            maxPurchaseDiamonds: Number(d.maxPurchaseDiamonds ?? QueueState.settings.buy.maxPurchaseDiamonds),
            jazzCashNumber: d.jazzCashNumber ?? QueueState.settings.buy.jazzCashNumber,
            jazzCashAccountTitle: d.jazzCashAccountTitle ?? QueueState.settings.buy.jazzCashAccountTitle,
            paymentInstructions: d.paymentInstructions ?? QueueState.settings.buy.paymentInstructions
          };
          if (
            window.EasyReferralNav.getCurrentRoute() === 'admin' &&
            window.EasyReferralAdmin.getActiveTab() === 'settings'
          ) {
            window.EasyReferralAdmin.renderAdminView();
          }
        }
      });

    const u5 = fb.db
      .collection('app_settings')
      .doc('withdrawal')
      .onSnapshot((doc) => {
        if (doc.exists) {
          const d = doc.data();
          QueueState.settings.withdrawal = {
            sellRatePkrPerDiamond: Number(
              d.sellRatePkrPerDiamond ?? QueueState.settings.withdrawal.sellRatePkrPerDiamond
            ),
            minWithdrawalDiamonds: Number(
              d.minWithdrawalDiamonds ?? QueueState.settings.withdrawal.minWithdrawalDiamonds
            ),
            maxWithdrawalDiamonds: Number(
              d.maxWithdrawalDiamonds ?? QueueState.settings.withdrawal.maxWithdrawalDiamonds
            ),
            withdrawalFeePercent: Number(
              d.withdrawalFeePercent ?? QueueState.settings.withdrawal.withdrawalFeePercent
            ),
            withdrawalInstructions:
              d.withdrawalInstructions ?? QueueState.settings.withdrawal.withdrawalInstructions
          };
          if (
            window.EasyReferralNav.getCurrentRoute() === 'admin' &&
            window.EasyReferralAdmin.getActiveTab() === 'settings'
          ) {
            window.EasyReferralAdmin.renderAdminView();
          }
        }
      });

    const u6 = fb.db
      .collection('app_settings')
      .doc('tasks')
      .onSnapshot((doc) => {
        if (doc.exists) {
          const d = doc.data();
          QueueState.settings.tasks = {
            platformCommissionPercent: Number(
              d.platformCommissionPercent ?? QueueState.settings.tasks.platformCommissionPercent
            ),
            minWorkerReward: Number(d.minWorkerReward ?? QueueState.settings.tasks.minWorkerReward),
            minWorkersCount: Number(d.minWorkersCount ?? QueueState.settings.tasks.minWorkersCount),
            maxWorkersCount: Number(d.maxWorkersCount ?? QueueState.settings.tasks.maxWorkersCount)
          };
          if (
            window.EasyReferralNav.getCurrentRoute() === 'admin' &&
            window.EasyReferralAdmin.getActiveTab() === 'settings'
          ) {
            window.EasyReferralAdmin.renderAdminView();
          }
        }
      });

    QueueState.unsubs = [u1, u2, u3, u4, u5, u6];
  }

  function renderBuyRequestsTab() {
    const filter = QueueState.purchaseFilter;
    const items =
      filter === 'ALL'
        ? QueueState.purchases
        : QueueState.purchases.filter((p) => (p.status || 'Pending') === filter);

    const pills = ['Pending', 'Approved', 'Rejected', 'ALL'];

    return `
      <div class="wallet-stack">
        <div class="filter-pills-row">
          ${pills
            .map(
              (st) => `
              <button
                type="button"
                class="filter-pill ${filter === st ? 'is-active' : ''}"
                data-admin-buy-filter="${escapeHtml(st)}"
              >
                ${st === 'ALL' ? 'All Purchases' : escapeHtml(st)}
              </button>
            `
            )
            .join('')}
        </div>

        ${
          items.length === 0
            ? `<div class="empty-state">
                <div class="empty-state-icon"><i class="fa-regular fa-gem" aria-hidden="true"></i></div>
                <h3 class="empty-state-title">No Purchase Requests in "${escapeHtml(filter)}"</h3>
                <p class="empty-state-text">Submitted JazzCash Diamond purchase requests will appear here for manual review.</p>
              </div>`
            : `<div class="admin-queue-list">
                ${items
                  .map((p) => {
                    const isPending = (p.status || 'Pending') === 'Pending';
                    return `
                      <div class="admin-queue-card">
                        <div class="admin-queue-top">
                          <div>
                            <div class="admin-queue-title">
                              ${Number(p.diamondsQuantity || 0).toLocaleString('en-PK')} 💎 — ${window.EasyReferralApp.formatPKR(p.amountPkr || 0)}
                            </div>
                            <div class="admin-queue-meta" style="margin-top:4px;">
                              <span><strong>User:</strong> ${escapeHtml(p.userName || p.userId)}</span>
                              <span><strong>TID:</strong> ${escapeHtml(p.transactionId || '—')}</span>
                              <span><strong>Date:</strong> ${escapeHtml(formatDateTime(p.createdAt))}</span>
                            </div>
                          </div>
                          <span class="badge ${getPurchaseBadge(p.status)}">${escapeHtml(p.status || 'Pending')}</span>
                        </div>

                        ${
                          p.rejectionReason
                            ? `<div class="purchase-rejection-box">Rejection Reason: ${escapeHtml(p.rejectionReason)}</div>`
                            : ''
                        }

                        <div class="admin-queue-actions">
                          ${
                            p.screenshotUrl
                              ? `<button
                                  type="button"
                                  class="btn btn-ghost btn-sm"
                                  data-admin-view-img="${escapeHtml(p.screenshotUrl)}"
                                  data-admin-img-title="Purchase TID ${escapeHtml(p.transactionId || p.id)}"
                                >
                                  <i class="fa-regular fa-image" aria-hidden="true"></i>
                                  <span>View Receipt</span>
                                </button>`
                              : ''
                          }
                          ${
                            isPending
                              ? `<button
                                  type="button"
                                  class="btn btn-primary btn-sm"
                                  data-admin-approve-buy="${escapeHtml(p.id)}"
                                >
                                  <i class="fa-solid fa-check" aria-hidden="true"></i>
                                  <span>Approve &amp; Credit</span>
                                </button>
                                <button
                                  type="button"
                                  class="btn btn-danger btn-sm"
                                  data-admin-toggle-reject-buy="${escapeHtml(p.id)}"
                                >
                                  <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                                  <span>Reject</span>
                                </button>`
                              : ''
                          }
                        </div>

                        ${
                          isPending
                            ? `<div id="admin-buy-reject-panel-${escapeHtml(p.id)}" class="admin-action-panel is-hidden">
                                <label class="form-label" for="admin-buy-reject-reason-${escapeHtml(p.id)}">
                                  Rejection Reason (Required)
                                </label>
                                <input
                                  type="text"
                                  id="admin-buy-reject-reason-${escapeHtml(p.id)}"
                                  class="form-control"
                                  placeholder="e.g., TID not found in JazzCash statement or mismatched amount"
                                />
                                <div class="admin-queue-actions">
                                  <button
                                    type="button"
                                    class="btn btn-danger btn-sm"
                                    data-admin-confirm-reject-buy="${escapeHtml(p.id)}"
                                  >
                                    Confirm Rejection
                                  </button>
                                  <button
                                    type="button"
                                    class="btn btn-ghost btn-sm"
                                    data-admin-cancel-reject-buy="${escapeHtml(p.id)}"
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
  }

  function renderWithdrawalsTab() {
    const filter = QueueState.withdrawalFilter;
    const items =
      filter === 'ALL'
        ? QueueState.withdrawals
        : QueueState.withdrawals.filter((w) => (w.status || 'Pending') === filter);

    const pills = ['Pending', 'Paid', 'Rejected', 'ALL'];

    return `
      <div class="wallet-stack">
        <div class="filter-pills-row">
          ${pills
            .map(
              (st) => `
              <button
                type="button"
                class="filter-pill ${filter === st ? 'is-active' : ''}"
                data-admin-wd-filter="${escapeHtml(st)}"
              >
                ${st === 'ALL' ? 'All Withdrawals' : escapeHtml(st)}
              </button>
            `
            )
            .join('')}
        </div>

        ${
          items.length === 0
            ? `<div class="empty-state">
                <div class="empty-state-icon"><i class="fa-solid fa-money-bill-transfer" aria-hidden="true"></i></div>
                <h3 class="empty-state-title">No Withdrawal Requests in "${escapeHtml(filter)}"</h3>
                <p class="empty-state-text">JazzCash withdrawal requests submitted by users will appear here.</p>
              </div>`
            : `<div class="admin-queue-list">
                ${items
                  .map((w) => {
                    const isPending = (w.status || 'Pending') === 'Pending';
                    return `
                      <div class="admin-queue-card">
                        <div class="admin-queue-top">
                          <div>
                            <div class="admin-queue-title">
                              ${Number(w.diamondsAmount || 0).toLocaleString('en-PK')} 💎 → ${window.EasyReferralApp.formatPKR(w.payoutAmountPkr || 0)}
                            </div>
                            <div class="admin-queue-meta" style="margin-top:4px;">
                              <span><strong>User:</strong> ${escapeHtml(w.userName || w.userId)}</span>
                              <span><strong>JazzCash:</strong> ${escapeHtml(w.jazzCashNumber || '—')}</span>
                              <span><strong>Title:</strong> ${escapeHtml(w.accountTitle || '—')}</span>
                              <span><strong>Date:</strong> ${escapeHtml(formatDateTime(w.createdAt))}</span>
                            </div>
                          </div>
                          <span class="badge ${getWithdrawalBadge(w.status)}">${escapeHtml(w.status || 'Pending')}</span>
                        </div>

                        ${
                          w.payoutTid
                            ? `<div style="font-size:0.8125rem;color:var(--color-success);font-weight:700;">Payout TID: ${escapeHtml(w.payoutTid)}</div>`
                            : ''
                        }
                        ${
                          w.rejectionReason
                            ? `<div class="purchase-rejection-box">Rejection Reason: ${escapeHtml(w.rejectionReason)}</div>`
                            : ''
                        }

                        ${
                          isPending
                            ? `<div class="admin-action-panel">
                                <div class="form-group" style="margin-bottom:4px;">
                                  <label class="form-label" for="admin-wd-tid-${escapeHtml(w.id)}">
                                    JazzCash Payout TID (Optional)
                                  </label>
                                  <input
                                    type="text"
                                    id="admin-wd-tid-${escapeHtml(w.id)}"
                                    class="form-control"
                                    placeholder="e.g., JC-987654321"
                                  />
                                </div>
                                <div class="admin-queue-actions">
                                  <button
                                    type="button"
                                    class="btn btn-primary btn-sm"
                                    data-admin-approve-wd="${escapeHtml(w.id)}"
                                  >
                                    <i class="fa-solid fa-check" aria-hidden="true"></i>
                                    <span>Approve &amp; Mark Paid</span>
                                  </button>
                                  <button
                                    type="button"
                                    class="btn btn-danger btn-sm"
                                    data-admin-toggle-reject-wd="${escapeHtml(w.id)}"
                                  >
                                    <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                                    <span>Reject &amp; Refund</span>
                                  </button>
                                </div>
                                <div id="admin-wd-reject-panel-${escapeHtml(w.id)}" class="is-hidden" style="margin-top:8px;">
                                  <label class="form-label" for="admin-wd-reject-reason-${escapeHtml(w.id)}">
                                    Rejection Reason (Required)
                                  </label>
                                  <input
                                    type="text"
                                    id="admin-wd-reject-reason-${escapeHtml(w.id)}"
                                    class="form-control"
                                    placeholder="e.g., Invalid JazzCash account title or number"
                                  />
                                  <div class="admin-queue-actions" style="margin-top:8px;">
                                    <button
                                      type="button"
                                      class="btn btn-danger btn-sm"
                                      data-admin-confirm-reject-wd="${escapeHtml(w.id)}"
                                    >
                                      Confirm Rejection &amp; Refund
                                    </button>
                                  </div>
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
  }

  function renderDisputesTab() {
    const filter = QueueState.disputeFilter;
    const items =
      filter === 'ALL'
        ? QueueState.disputes
        : QueueState.disputes.filter((d) => (d.status || 'Open') === filter);

    const pills = ['Open', 'Resolved — Approved', 'Resolved — Rejected', 'ALL'];

    return `
      <div class="wallet-stack">
        <div class="filter-pills-row">
          ${pills
            .map(
              (st) => `
              <button
                type="button"
                class="filter-pill ${filter === st ? 'is-active' : ''}"
                data-admin-disp-filter="${escapeHtml(st)}"
              >
                ${st === 'ALL' ? 'All Disputes' : escapeHtml(st)}
              </button>
            `
            )
            .join('')}
        </div>

        ${
          items.length === 0
            ? `<div class="empty-state">
                <div class="empty-state-icon"><i class="fa-solid fa-scale-balanced" aria-hidden="true"></i></div>
                <h3 class="empty-state-title">No Disputes in "${escapeHtml(filter)}"</h3>
                <p class="empty-state-text">Disputed task submissions will appear here for admin decision.</p>
              </div>`
            : `<div class="admin-queue-list">
                ${items
                  .map((d) => {
                    const isOpen = (d.status || 'Open') === 'Open';
                    return `
                      <div class="admin-queue-card">
                        <div class="admin-queue-top">
                          <div>
                            <div class="admin-queue-title">${escapeHtml(d.taskTitle || 'Referral Task')}</div>
                            <div class="admin-queue-meta" style="margin-top:4px;">
                              <span><strong>Worker:</strong> ${escapeHtml(d.workerName || d.workerId)}</span>
                              <span><strong>Account/ID:</strong> ${escapeHtml(d.accountOrUsername || '—')}</span>
                              <span><strong>Worker Reward:</strong> ${Number(d.workerReward || 0).toLocaleString('en-PK')} 💎</span>
                              <span><strong>Filed:</strong> ${escapeHtml(formatDateTime(d.createdAt))}</span>
                            </div>
                          </div>
                          <span class="badge ${getDisputeBadge(d.status)}">${escapeHtml(d.status || 'Open')}</span>
                        </div>

                        <div class="submission-details-box">
                          <div><strong>Dispute Reason:</strong> ${escapeHtml(d.disputeReason || '—')}</div>
                          <div style="margin-top:6px;">${escapeHtml(d.disputeDetails || '')}</div>
                          ${
                            d.posterRejectionReason
                              ? `<div style="margin-top:6px;color:var(--color-danger);font-weight:600;">Poster Rejection: ${escapeHtml(d.posterRejectionReason)}</div>`
                              : ''
                          }
                        </div>

                        ${
                          d.adminNote
                            ? `<div class="dispute-resolution-note">Admin Decision Note: ${escapeHtml(d.adminNote)}</div>`
                            : ''
                        }

                        <div class="admin-queue-actions">
                          ${
                            d.originalScreenshotUrl
                              ? `<button
                                  type="button"
                                  class="btn btn-ghost btn-sm"
                                  data-admin-view-img="${escapeHtml(d.originalScreenshotUrl)}"
                                  data-admin-img-title="Original Submission Proof"
                                >
                                  <i class="fa-regular fa-image" aria-hidden="true"></i>
                                  <span>Original Proof</span>
                                </button>`
                              : ''
                          }
                          ${
                            d.extraScreenshotUrl
                              ? `<button
                                  type="button"
                                  class="btn btn-ghost btn-sm"
                                  data-admin-view-img="${escapeHtml(d.extraScreenshotUrl)}"
                                  data-admin-img-title="Extra Dispute Proof"
                                >
                                  <i class="fa-regular fa-image" aria-hidden="true"></i>
                                  <span>Extra Proof</span>
                                </button>`
                              : ''
                          }
                        </div>

                        ${
                          isOpen
                            ? `<div class="admin-action-panel">
                                <label class="form-label" for="admin-disp-note-${escapeHtml(d.id)}">
                                  Admin Resolution Note (Optional)
                                </label>
                                <input
                                  type="text"
                                  id="admin-disp-note-${escapeHtml(d.id)}"
                                  class="form-control"
                                  placeholder="Note explaining decision for worker & poster..."
                                />
                                <div class="admin-queue-actions">
                                  <button
                                    type="button"
                                    class="btn btn-primary btn-sm"
                                    data-admin-resolve-disp="${escapeHtml(d.id)}"
                                    data-admin-disp-decision="approve"
                                  >
                                    <i class="fa-solid fa-check" aria-hidden="true"></i>
                                    <span>Approve for Worker</span>
                                  </button>
                                  <button
                                    type="button"
                                    class="btn btn-danger btn-sm"
                                    data-admin-resolve-disp="${escapeHtml(d.id)}"
                                    data-admin-disp-decision="reject"
                                  >
                                    <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                                    <span>Reject Dispute</span>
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
  }

  function renderSettingsTab() {
    const b = QueueState.settings.buy;
    const w = QueueState.settings.withdrawal;
    const t = QueueState.settings.tasks;

    return `
      <div class="admin-settings-grid">
        <!-- Buy Diamonds & JazzCash Settings -->
        <div class="card">
          <h2 class="card-title">Buy Diamonds &amp; JazzCash Settings</h2>
          <p class="card-muted" style="margin-bottom:14px;">Updates <code>app_settings/buy_diamonds</code> live.</p>

          <form id="form-admin-settings-buy" class="auth-form" novalidate>
            <div class="form-group">
              <label class="form-label" for="set-buy-rate">PKR per Diamond (Buy Rate)</label>
              <input type="number" id="set-buy-rate" class="form-control" step="0.01" min="0.01" value="${escapeHtml(b.buyRatePkrPerDiamond)}" required />
            </div>

            <div class="task-form-row-2">
              <div class="form-group">
                <label class="form-label" for="set-buy-min">Min Purchase (💎)</label>
                <input type="number" id="set-buy-min" class="form-control" step="1" min="1" value="${escapeHtml(b.minPurchaseDiamonds)}" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="set-buy-max">Max Purchase (💎)</label>
                <input type="number" id="set-buy-max" class="form-control" step="1" min="1" value="${escapeHtml(b.maxPurchaseDiamonds)}" required />
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="set-jc-number">Official JazzCash Number</label>
              <input type="text" id="set-jc-number" class="form-control" value="${escapeHtml(b.jazzCashNumber)}" required />
            </div>

            <div class="form-group">
              <label class="form-label" for="set-jc-title">Official JazzCash Account Title</label>
              <input type="text" id="set-jc-title" class="form-control" value="${escapeHtml(b.jazzCashAccountTitle)}" required />
            </div>

            <div class="form-group">
              <label class="form-label" for="set-buy-instructions">Payment Instructions</label>
              <textarea id="set-buy-instructions" class="form-control" rows="3">${escapeHtml(b.paymentInstructions)}</textarea>
            </div>

            <button type="submit" class="btn btn-primary btn-block">
              <i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>
              <span>Save Buy Settings</span>
            </button>
          </form>
        </div>

        <!-- Sell / Withdrawal & Task Commission Settings -->
        <div class="wallet-stack">
          <div class="card">
            <h2 class="card-title">Sell &amp; Withdrawal Settings</h2>
            <p class="card-muted" style="margin-bottom:14px;">Updates <code>app_settings/withdrawal</code> live.</p>

            <form id="form-admin-settings-wd" class="auth-form" novalidate>
              <div class="task-form-row-2">
                <div class="form-group">
                  <label class="form-label" for="set-sell-rate">PKR per Diamond (Sell Rate)</label>
                  <input type="number" id="set-sell-rate" class="form-control" step="0.01" min="0.01" value="${escapeHtml(w.sellRatePkrPerDiamond)}" required />
                </div>
                <div class="form-group">
                  <label class="form-label" for="set-wd-fee">Withdrawal Fee (%)</label>
                  <input type="number" id="set-wd-fee" class="form-control" step="0.1" min="0" max="50" value="${escapeHtml(w.withdrawalFeePercent)}" required />
                </div>
              </div>

              <div class="task-form-row-2">
                <div class="form-group">
                  <label class="form-label" for="set-wd-min">Min Withdrawal (💎)</label>
                  <input type="number" id="set-wd-min" class="form-control" step="1" min="1" value="${escapeHtml(w.minWithdrawalDiamonds)}" required />
                </div>
                <div class="form-group">
                  <label class="form-label" for="set-wd-max">Max Withdrawal (💎)</label>
                  <input type="number" id="set-wd-max" class="form-control" step="1" min="1" value="${escapeHtml(w.maxWithdrawalDiamonds)}" required />
                </div>
              </div>

              <div class="form-group">
                <label class="form-label" for="set-wd-instructions">Withdrawal Instructions</label>
                <textarea id="set-wd-instructions" class="form-control" rows="2">${escapeHtml(w.withdrawalInstructions)}</textarea>
              </div>

              <button type="submit" class="btn btn-primary btn-block">
                <i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>
                <span>Save Withdrawal Settings</span>
              </button>
            </form>
          </div>

          <div class="card">
            <h2 class="card-title">Task &amp; Commission Settings</h2>
            <p class="card-muted" style="margin-bottom:14px;">Updates <code>app_settings/tasks</code> live.</p>

            <form id="form-admin-settings-tasks" class="auth-form" novalidate>
              <div class="task-form-row-2">
                <div class="form-group">
                  <label class="form-label" for="set-task-comm">Platform Commission (%)</label>
                  <input type="number" id="set-task-comm" class="form-control" step="0.5" min="0" max="80" value="${escapeHtml(t.platformCommissionPercent)}" required />
                </div>
                <div class="form-group">
                  <label class="form-label" for="set-min-reward">Min Worker Reward (💎)</label>
                  <input type="number" id="set-min-reward" class="form-control" step="1" min="1" value="${escapeHtml(t.minWorkerReward)}" required />
                </div>
              </div>

              <div class="task-form-row-2">
                <div class="form-group">
                  <label class="form-label" for="set-min-workers">Min Workers Count</label>
                  <input type="number" id="set-min-workers" class="form-control" step="1" min="1" value="${escapeHtml(t.minWorkersCount)}" required />
                </div>
                <div class="form-group">
                  <label class="form-label" for="set-max-workers">Max Workers Count</label>
                  <input type="number" id="set-max-workers" class="form-control" step="1" min="1" value="${escapeHtml(t.maxWorkersCount)}" required />
                </div>
              </div>

              <button type="submit" class="btn btn-primary btn-block">
                <i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>
                <span>Save Task Settings</span>
              </button>
            </form>
          </div>
        </div>
      </div>
    `;
  }

  async function saveSettingsDoc(docId, payload) {
    const fb = window.EasyReferralFirebase;
    const adminUid = window.EasyReferralApp?.state?.user?.uid || 'admin';
    if (!fb || !fb.db) {
      throw new Error('Firestore is not initialized.');
    }
    await fb.db
      .collection('app_settings')
      .doc(docId)
      .set(
        {
          ...payload,
          updatedBy: adminUid,
          updatedAt: fb.FieldValue.serverTimestamp()
        },
        { merge: true }
      );
  }

  function bindAdminQueueEvents() {
    const container = document.getElementById('admin-tab-body');
    if (!container) return;

    const adminUid = window.EasyReferralApp?.state?.user?.uid || 'admin';

    container.querySelectorAll('[data-admin-view-img]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openAdminImageModal(
          btn.getAttribute('data-admin-view-img'),
          btn.getAttribute('data-admin-img-title')
        );
      });
    });

    // Purchases filters & actions
    container.querySelectorAll('[data-admin-buy-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        QueueState.purchaseFilter = btn.getAttribute('data-admin-buy-filter') || 'Pending';
        window.EasyReferralAdmin.renderAdminView();
      });
    });

    container.querySelectorAll('[data-admin-approve-buy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const reqId = btn.getAttribute('data-admin-approve-buy');
        if (!reqId || !window.EasyReferralPurchases?.approveDiamondPurchase) return;
        window.EasyReferralApp.setLoading(true, 'Approving purchase & crediting Diamonds...');
        try {
          await window.EasyReferralPurchases.approveDiamondPurchase(reqId, adminUid);
          window.EasyReferralApp.showToast('Purchase approved and Diamonds credited!', 'success');
        } catch (err) {
          window.EasyReferralApp.showToast(err.message || 'Approval failed.', 'danger');
        } finally {
          window.EasyReferralApp.setLoading(false);
        }
      });
    });

    container.querySelectorAll('[data-admin-toggle-reject-buy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const reqId = btn.getAttribute('data-admin-toggle-reject-buy');
        document.getElementById(`admin-buy-reject-panel-${reqId}`)?.classList.remove('is-hidden');
        document.getElementById(`admin-buy-reject-reason-${reqId}`)?.focus();
      });
    });

    container.querySelectorAll('[data-admin-cancel-reject-buy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const reqId = btn.getAttribute('data-admin-cancel-reject-buy');
        document.getElementById(`admin-buy-reject-panel-${reqId}`)?.classList.add('is-hidden');
      });
    });

    container.querySelectorAll('[data-admin-confirm-reject-buy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const reqId = btn.getAttribute('data-admin-confirm-reject-buy');
        const reason = document.getElementById(`admin-buy-reject-reason-${reqId}`)?.value || '';
        if (!reqId || !window.EasyReferralPurchases?.rejectDiamondPurchase) return;
        window.EasyReferralApp.setLoading(true, 'Rejecting purchase request...');
        try {
          await window.EasyReferralPurchases.rejectDiamondPurchase(reqId, reason, adminUid);
          window.EasyReferralApp.showToast('Purchase request rejected.', 'info');
        } catch (err) {
          window.EasyReferralApp.showToast(err.message || 'Rejection failed.', 'danger');
        } finally {
          window.EasyReferralApp.setLoading(false);
        }
      });
    });

    // Withdrawals filters & actions
    container.querySelectorAll('[data-admin-wd-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        QueueState.withdrawalFilter = btn.getAttribute('data-admin-wd-filter') || 'Pending';
        window.EasyReferralAdmin.renderAdminView();
      });
    });

    container.querySelectorAll('[data-admin-approve-wd]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const wdId = btn.getAttribute('data-admin-approve-wd');
        const tid = document.getElementById(`admin-wd-tid-${wdId}`)?.value || '';
        if (!wdId || !window.EasyReferralWithdrawals?.approveWithdrawalRequest) return;
        window.EasyReferralApp.setLoading(true, 'Marking withdrawal as Paid...');
        try {
          await window.EasyReferralWithdrawals.approveWithdrawalRequest(wdId, tid, adminUid);
          window.EasyReferralApp.showToast('Withdrawal approved and marked Paid!', 'success');
        } catch (err) {
          window.EasyReferralApp.showToast(err.message || 'Failed to approve withdrawal.', 'danger');
        } finally {
          window.EasyReferralApp.setLoading(false);
        }
      });
    });

    container.querySelectorAll('[data-admin-toggle-reject-wd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const wdId = btn.getAttribute('data-admin-toggle-reject-wd');
        document.getElementById(`admin-wd-reject-panel-${wdId}`)?.classList.remove('is-hidden');
        document.getElementById(`admin-wd-reject-reason-${wdId}`)?.focus();
      });
    });

    container.querySelectorAll('[data-admin-confirm-reject-wd]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const wdId = btn.getAttribute('data-admin-confirm-reject-wd');
        const reason = document.getElementById(`admin-wd-reject-reason-${wdId}`)?.value || '';
        if (!wdId || !window.EasyReferralWithdrawals?.rejectWithdrawalRequest) return;
        window.EasyReferralApp.setLoading(true, 'Rejecting withdrawal & refunding Diamonds...');
        try {
          await window.EasyReferralWithdrawals.rejectWithdrawalRequest(wdId, reason, adminUid);
          window.EasyReferralApp.showToast('Withdrawal rejected and Diamonds refunded!', 'info');
        } catch (err) {
          window.EasyReferralApp.showToast(err.message || 'Rejection failed.', 'danger');
        } finally {
          window.EasyReferralApp.setLoading(false);
        }
      });
    });

    // Disputes filters & actions
    container.querySelectorAll('[data-admin-disp-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        QueueState.disputeFilter = btn.getAttribute('data-admin-disp-filter') || 'Open';
        window.EasyReferralAdmin.renderAdminView();
      });
    });

    container.querySelectorAll('[data-admin-resolve-disp]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const dispId = btn.getAttribute('data-admin-resolve-disp');
        const decision = btn.getAttribute('data-admin-disp-decision');
        const note = document.getElementById(`admin-disp-note-${dispId}`)?.value || '';
        if (!dispId || !decision || !window.EasyReferralDisputes?.resolveDisputeByAdmin) return;
        window.EasyReferralApp.setLoading(true, 'Resolving dispute...');
        try {
          await window.EasyReferralDisputes.resolveDisputeByAdmin(dispId, decision, note, adminUid);
          window.EasyReferralApp.showToast(
            decision === 'approve' ? 'Dispute approved for worker!' : 'Dispute rejected.',
            decision === 'approve' ? 'success' : 'info'
          );
        } catch (err) {
          window.EasyReferralApp.showToast(err.message || 'Failed to resolve dispute.', 'danger');
        } finally {
          window.EasyReferralApp.setLoading(false);
        }
      });
    });

    // Settings forms
    document.getElementById('form-admin-settings-buy')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const buyRatePkrPerDiamond = Number(document.getElementById('set-buy-rate')?.value);
      const minPurchaseDiamonds = Number(document.getElementById('set-buy-min')?.value);
      const maxPurchaseDiamonds = Number(document.getElementById('set-buy-max')?.value);
      const jazzCashNumber = (document.getElementById('set-jc-number')?.value || '').trim();
      const jazzCashAccountTitle = (document.getElementById('set-jc-title')?.value || '').trim();
      const paymentInstructions = (document.getElementById('set-buy-instructions')?.value || '').trim();

      if (!(buyRatePkrPerDiamond > 0) || !(minPurchaseDiamonds >= 1) || !(maxPurchaseDiamonds >= minPurchaseDiamonds)) {
        window.EasyReferralApp.showToast('Check buy rate and min/max purchase limits.', 'warning');
        return;
      }

      window.EasyReferralApp.setLoading(true, 'Saving Buy Diamonds settings...');
      try {
        await saveSettingsDoc('buy_diamonds', {
          buyRatePkrPerDiamond,
          minPurchaseDiamonds,
          maxPurchaseDiamonds,
          jazzCashNumber,
          jazzCashAccountTitle,
          paymentInstructions
        });
        window.EasyReferralApp.showToast('Buy & JazzCash settings updated!', 'success');
      } catch (err) {
        window.EasyReferralApp.showToast(err.message || 'Failed to save buy settings.', 'danger');
      } finally {
        window.EasyReferralApp.setLoading(false);
      }
    });

    document.getElementById('form-admin-settings-wd')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const sellRatePkrPerDiamond = Number(document.getElementById('set-sell-rate')?.value);
      const withdrawalFeePercent = Number(document.getElementById('set-wd-fee')?.value);
      const minWithdrawalDiamonds = Number(document.getElementById('set-wd-min')?.value);
      const maxWithdrawalDiamonds = Number(document.getElementById('set-wd-max')?.value);
      const withdrawalInstructions = (document.getElementById('set-wd-instructions')?.value || '').trim();

      if (
        !(sellRatePkrPerDiamond > 0) ||
        withdrawalFeePercent < 0 ||
        withdrawalFeePercent > 50 ||
        !(minWithdrawalDiamonds >= 1) ||
        !(maxWithdrawalDiamonds >= minWithdrawalDiamonds)
      ) {
        window.EasyReferralApp.showToast('Check sell rate, fee (0–50%), and withdrawal limits.', 'warning');
        return;
      }

      window.EasyReferralApp.setLoading(true, 'Saving Withdrawal settings...');
      try {
        await saveSettingsDoc('withdrawal', {
          sellRatePkrPerDiamond,
          withdrawalFeePercent,
          minWithdrawalDiamonds,
          maxWithdrawalDiamonds,
          withdrawalInstructions
        });
        window.EasyReferralApp.showToast('Withdrawal settings updated!', 'success');
      } catch (err) {
        window.EasyReferralApp.showToast(err.message || 'Failed to save withdrawal settings.', 'danger');
      } finally {
        window.EasyReferralApp.setLoading(false);
      }
    });

    document.getElementById('form-admin-settings-tasks')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const platformCommissionPercent = Number(document.getElementById('set-task-comm')?.value);
      const minWorkerReward = Number(document.getElementById('set-min-reward')?.value);
      const minWorkersCount = Number(document.getElementById('set-min-workers')?.value);
      const maxWorkersCount = Number(document.getElementById('set-max-workers')?.value);

      if (
        platformCommissionPercent < 0 ||
        platformCommissionPercent > 80 ||
        !(minWorkerReward >= 1) ||
        !(minWorkersCount >= 1) ||
        !(maxWorkersCount >= minWorkersCount)
      ) {
        window.EasyReferralApp.showToast('Check commission (0–80%), reward, and worker count limits.', 'warning');
        return;
      }

      window.EasyReferralApp.setLoading(true, 'Saving Task & Commission settings...');
      try {
        await saveSettingsDoc('tasks', {
          platformCommissionPercent,
          minWorkerReward,
          minWorkersCount,
          maxWorkersCount
        });
        window.EasyReferralApp.showToast('Task & commission settings updated!', 'success');
      } catch (err) {
        window.EasyReferralApp.showToast(err.message || 'Failed to save task settings.', 'danger');
      } finally {
        window.EasyReferralApp.setLoading(false);
      }
    });
  }

  function initAdminQueuesModule() {
    document.addEventListener('easyreferral:admin-authorized', () => {
      subscribeToAdminQueues();
    });

    document.addEventListener('easyreferral:admin-revoked', () => {
      detachQueueListeners();
    });

    document.addEventListener('easyreferral:admin-rendered', () => {
      bindAdminQueueEvents();
    });

    if (window.EasyReferralAdmin?.isCurrentUserAdmin()) {
      subscribeToAdminQueues();
      bindAdminQueueEvents();
    }
  }

  window.EasyReferralAdminQueues = {
    renderBuyRequestsTab,
    renderWithdrawalsTab,
    renderDisputesTab,
    renderSettingsTab,
    initAdminQueuesModule
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAdminQueuesModule);
  } else {
    initAdminQueuesModule();
  }
})();

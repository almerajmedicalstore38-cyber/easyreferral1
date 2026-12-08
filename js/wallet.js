(function () {
  'use strict';

  const TRANSACTION_TYPES = [
    'Diamond Purchase',
    'Task Hold',
    'Task Refund',
    'Worker Reward',
    'Diamond Sale',
    'Admin Adjustment'
  ];

  const WalletModuleState = {
    transactions: [],
    activeFilter: 'ALL',
    txUnsubscribe: null,
    ratesUnsubscribe: null,
    rates: {
      buyRatePkrPerDiamond: 1,
      sellRatePkrPerDiamond: 1
    }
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
    if (!ts) return 'Pending timestamp';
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

  function getTransactionVisualMeta(tx) {
    const type = tx.type || 'Transaction';
    const direction = tx.direction || 'credit'; // 'credit' | 'debit' | 'hold' | 'release'

    if (type === 'Diamond Purchase') {
      return { icon: 'fa-regular fa-gem', badgeClass: 'is-credit', sign: '+', amountClass: 'is-positive' };
    }
    if (type === 'Worker Reward') {
      return { icon: 'fa-solid fa-award', badgeClass: 'is-credit', sign: '+', amountClass: 'is-positive' };
    }
    if (type === 'Task Refund') {
      return { icon: 'fa-solid fa-rotate-left', badgeClass: 'is-credit', sign: '+', amountClass: 'is-positive' };
    }
    if (type === 'Task Hold') {
      return { icon: 'fa-solid fa-lock', badgeClass: 'is-hold', sign: '-', amountClass: 'is-hold' };
    }
    if (type === 'Diamond Sale') {
      return { icon: 'fa-solid fa-money-bill-transfer', badgeClass: 'is-debit', sign: '-', amountClass: 'is-negative' };
    }
    if (type === 'Admin Adjustment') {
      const isNegative = direction === 'debit' || Number(tx.amount || 0) < 0;
      return {
        icon: 'fa-solid fa-sliders',
        badgeClass: isNegative ? 'is-debit' : 'is-neutral',
        sign: isNegative ? '-' : '+',
        amountClass: isNegative ? 'is-negative' : 'is-positive'
      };
    }

    return { icon: 'fa-solid fa-receipt', badgeClass: 'is-neutral', sign: '', amountClass: '' };
  }

  function subscribeToRates() {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db) return;

    if (typeof WalletModuleState.ratesUnsubscribe === 'function') {
      WalletModuleState.ratesUnsubscribe();
    }

    WalletModuleState.ratesUnsubscribe = fb.db
      .collection('app_settings')
      .doc('rates')
      .onSnapshot(
        (docSnap) => {
          if (docSnap.exists) {
            const data = docSnap.data();
            WalletModuleState.rates.buyRatePkrPerDiamond = Number(data.buyRatePkrPerDiamond || 1);
            WalletModuleState.rates.sellRatePkrPerDiamond = Number(data.sellRatePkrPerDiamond || 1);
            renderWalletView();
          }
        },
        () => {
          // Default 1:1 rate applies if app_settings/rates is not yet created
        }
      );
  }

  function subscribeToTransactions(uid) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !uid) return;

    if (typeof WalletModuleState.txUnsubscribe === 'function') {
      WalletModuleState.txUnsubscribe();
    }

    WalletModuleState.txUnsubscribe = fb.db
      .collection('wallet_transactions')
      .where('userId', '==', uid)
      .orderBy('createdAt', 'desc')
      .limit(100)
      .onSnapshot(
        (snapshot) => {
          WalletModuleState.transactions = snapshot.docs.map((doc) => ({
            id: doc.id,
            ...doc.data()
          }));

          renderWalletView();
          renderTransactionsView();

          document.dispatchEvent(
            new CustomEvent('easyreferral:transactions-updated', {
              detail: WalletModuleState.transactions
            })
          );
        },
        (error) => {
          console.error('Wallet transactions listener error:', error);
        }
      );
  }

  function detachWalletListeners() {
    if (typeof WalletModuleState.txUnsubscribe === 'function') {
      WalletModuleState.txUnsubscribe();
      WalletModuleState.txUnsubscribe = null;
    }
    WalletModuleState.transactions = [];
  }

  function openTransactionDetailModal(txId) {
    const tx = WalletModuleState.transactions.find((item) => item.id === txId);
    if (!tx) return;

    const meta = getTransactionVisualMeta(tx);
    const absAmount = Math.abs(Number(tx.amount || 0));
    const status = (tx.status || 'completed').toUpperCase();

    const html = `
      <div class="tx-detail-grid">
        <div class="tx-detail-row">
          <span class="tx-detail-key">Transaction Type</span>
          <span class="tx-detail-val">${escapeHtml(tx.type || 'Transaction')}</span>
        </div>
        <div class="tx-detail-row">
          <span class="tx-detail-key">Amount</span>
          <span class="tx-detail-val">${meta.sign}${absAmount.toLocaleString('en-PK', {minimumFractionDigits: 0, maximumFractionDigits: 2})} 💎</span>
        </div>
        <div class="tx-detail-row">
          <span class="tx-detail-key">Status</span>
          <span class="tx-detail-val">${escapeHtml(status)}</span>
        </div>
        <div class="tx-detail-row">
          <span class="tx-detail-key">Transaction ID</span>
          <span class="tx-detail-val">${escapeHtml(tx.id)}</span>
        </div>
        ${
          tx.referenceId
            ? `<div class="tx-detail-row">
                <span class="tx-detail-key">Reference ID</span>
                <span class="tx-detail-val">${escapeHtml(tx.referenceId)}</span>
              </div>`
            : ''
        }
        ${
          typeof tx.balanceBefore === 'number'
            ? `<div class="tx-detail-row">
                <span class="tx-detail-key">Balance Before</span>
                <span class="tx-detail-val">${tx.balanceBefore.toLocaleString('en-PK', {minimumFractionDigits: 0, maximumFractionDigits: 2})} 💎</span>
              </div>`
            : ''
        }
        ${
          typeof tx.balanceAfter === 'number'
            ? `<div class="tx-detail-row">
                <span class="tx-detail-key">Balance After</span>
                <span class="tx-detail-val">${tx.balanceAfter.toLocaleString('en-PK', {minimumFractionDigits: 0, maximumFractionDigits: 2})} 💎</span>
              </div>`
            : ''
        }
        ${
          tx.note || tx.reason
            ? `<div class="tx-detail-row">
                <span class="tx-detail-key">Note / Reason</span>
                <span class="tx-detail-val">${escapeHtml(tx.note || tx.reason)}</span>
              </div>`
            : ''
        }
        <div class="tx-detail-row">
          <span class="tx-detail-key">Date &amp; Time</span>
          <span class="tx-detail-val">${escapeHtml(formatDateTime(tx.createdAt))}</span>
        </div>
      </div>
    `;

    window.EasyReferralApp.openDetailModal({
      title: 'Transaction Receipt',
      html
    });
  }

  function buildTransactionListHtml(transactions, emptyMessage) {
    if (!transactions || transactions.length === 0) {
      return `
        <div class="empty-state">
          <div class="empty-state-icon"><i class="fa-solid fa-receipt" aria-hidden="true"></i></div>
          <h3 class="empty-state-title">No Transactions Yet</h3>
          <p class="empty-state-text">${escapeHtml(emptyMessage || 'Your Diamond purchases, task holds, and worker rewards will appear here automatically.')}</p>
          <button type="button" class="btn btn-primary btn-sm" data-navigate="buy-diamonds">
            Buy Diamonds
          </button>
        </div>
      `;
    }

    return `
      <div class="tx-list">
        ${transactions
          .map((tx) => {
            const meta = getTransactionVisualMeta(tx);
            const absAmount = Math.abs(Number(tx.amount || 0));
            const statusText = (tx.status || 'completed').toUpperCase();
            const subtitle = tx.note || tx.referenceId || formatDateTime(tx.createdAt);

            return `
              <div class="tx-row" data-tx-id="${escapeHtml(tx.id)}" role="button" tabindex="0">
                <div class="tx-row-left">
                  <div class="tx-type-icon ${meta.badgeClass}">
                    <i class="${meta.icon}" aria-hidden="true"></i>
                  </div>
                  <div class="tx-info">
                    <div class="tx-title">${escapeHtml(tx.type || 'Transaction')}</div>
                    <div class="tx-meta">${escapeHtml(subtitle)} • ${escapeHtml(formatDateTime(tx.createdAt))}</div>
                  </div>
                </div>
                <div class="tx-row-right">
                  <div class="tx-amount ${meta.amountClass}">
                    ${meta.sign}${absAmount.toLocaleString('en-PK')} 💎
                  </div>
                  <div class="tx-status-text">${escapeHtml(statusText)}</div>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function bindTransactionRowClicks(container) {
    if (!container) return;
    container.querySelectorAll('[data-tx-id]').forEach((row) => {
      const openHandler = () => {
        const txId = row.getAttribute('data-tx-id');
        if (txId) openTransactionDetailModal(txId);
      };
      row.addEventListener('click', openHandler);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openHandler();
        }
      });
    });
  }

  function renderGuestPrompt(container, title, description) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon"><i class="fa-solid fa-lock" aria-hidden="true"></i></div>
        <h2 class="empty-state-title">${escapeHtml(title)}</h2>
        <p class="empty-state-text">${escapeHtml(description)}</p>
        <button type="button" class="btn btn-primary" data-navigate="profile">
          Sign In / Create Account
        </button>
      </div>
    `;
  }

  function renderWalletView() {
    const container = document.getElementById('wallet-content');
    if (!container) return;

    const state = window.EasyReferralApp.state;
    if (!state.user) {
      renderGuestPrompt(
        container,
        'Sign In to Access Your Diamond Wallet',
        'View your Available, Held, Earned, and Spent Diamonds along with your verified transaction ledger.'
      );
      return;
    }

    const w = state.wallet;
    const sellRate = WalletModuleState.rates.sellRatePkrPerDiamond;
    const buyRate = WalletModuleState.rates.buyRatePkrPerDiamond;
    const availablePkr = Math.floor(w.availableDiamonds * sellRate);
    const recentFive = WalletModuleState.transactions.slice(0, 5);

    container.innerHTML = `
      <div class="wallet-stack">
        <div class="wallet-banner-card">
          <div class="wallet-banner-top">
            <div>
              <div class="wallet-banner-label">Available Balance</div>
              <div class="wallet-banner-amount">${window.EasyReferralApp.formatDiamonds(w.availableDiamonds)}</div>
              <div class="wallet-banner-sub">
                Estimated Cashout Value: <strong>${window.EasyReferralApp.formatPKR(availablePkr)}</strong>
                (1 💎 = Rs. ${sellRate} sell / Rs. ${buyRate} buy)
              </div>
            </div>

            <div class="wallet-banner-actions">
              <button type="button" class="btn btn-white btn-sm" data-navigate="buy-diamonds">
                <i class="fa-regular fa-gem" aria-hidden="true"></i>
                <span>Buy Diamonds</span>
              </button>
              <button type="button" class="btn btn-glass btn-sm" data-navigate="sell-diamonds">
                <i class="fa-solid fa-money-bill-transfer" aria-hidden="true"></i>
                <span>Sell Diamonds</span>
              </button>
            </div>
          </div>
        </div>

        <div class="wallet-breakdown-grid">
          <div class="wallet-stat-box">
            <div class="wallet-stat-title">Available Diamonds</div>
            <div class="wallet-stat-num">${w.availableDiamonds.toLocaleString('en-PK', {minimumFractionDigits: 0, maximumFractionDigits: 2})} 💎</div>
            <div class="wallet-stat-pkr">Ready to spend or withdraw</div>
          </div>

          <div class="wallet-stat-box">
            <div class="wallet-stat-title">Held Diamonds</div>
            <div class="wallet-stat-num">${w.heldDiamonds.toLocaleString('en-PK', {minimumFractionDigits: 0, maximumFractionDigits: 2})} 💎</div>
            <div class="wallet-stat-pkr">Locked in active posted tasks</div>
          </div>

          <div class="wallet-stat-box">
            <div class="wallet-stat-title">Total Earned</div>
            <div class="wallet-stat-num">${w.earnedDiamonds.toLocaleString('en-PK', {minimumFractionDigits: 0, maximumFractionDigits: 2})} 💎</div>
            <div class="wallet-stat-pkr">From completed referrals</div>
          </div>

          <div class="wallet-stat-box">
            <div class="wallet-stat-title">Total Spent</div>
            <div class="wallet-stat-num">${w.spentDiamonds.toLocaleString('en-PK', {minimumFractionDigits: 0, maximumFractionDigits: 2})} 💎</div>
            <div class="wallet-stat-pkr">Task budgets &amp; withdrawals</div>
          </div>
        </div>

        <div class="security-notice-bar" role="note">
          <i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
          <span>All Diamond balances are protected by atomic server transactions and cannot be edited manually from the client.</span>
        </div>

        <div class="card">
          <div class="section-header-row">
            <h2 class="section-heading">Recent Transactions</h2>
            <button type="button" class="btn btn-ghost btn-sm" data-navigate="transactions">
              View All (${WalletModuleState.transactions.length})
            </button>
          </div>
          ${buildTransactionListHtml(recentFive)}
        </div>
      </div>
    `;

    bindTransactionRowClicks(container);
  }

  function renderTransactionsView() {
    const container = document.getElementById('transactions-content');
    if (!container) return;

    const state = window.EasyReferralApp.state;
    if (!state.user) {
      renderGuestPrompt(
        container,
        'Sign In to View Transaction History',
        'Every Diamond purchase, task hold, refund, reward, and withdrawal is recorded here.'
      );
      return;
    }

    const activeFilter = WalletModuleState.activeFilter;
    const filtered =
      activeFilter === 'ALL'
        ? WalletModuleState.transactions
        : WalletModuleState.transactions.filter((tx) => tx.type === activeFilter);

    const pills = ['ALL', ...TRANSACTION_TYPES];

    container.innerHTML = `
      <div class="wallet-stack">
        <div class="filter-pills-row" role="tablist" aria-label="Filter transactions by type">
          ${pills
            .map(
              (type) => `
              <button
                type="button"
                class="filter-pill ${activeFilter === type ? 'is-active' : ''}"
                data-tx-filter="${escapeHtml(type)}"
              >
                ${type === 'ALL' ? 'All Transactions' : escapeHtml(type)}
              </button>
            `
            )
            .join('')}
        </div>

        ${buildTransactionListHtml(
          filtered,
          activeFilter === 'ALL'
            ? 'No wallet transactions recorded yet.'
            : `No "${activeFilter}" transactions found.`
        )}
      </div>
    `;

    container.querySelectorAll('[data-tx-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        WalletModuleState.activeFilter = btn.getAttribute('data-tx-filter') || 'ALL';
        renderTransactionsView();
      });
    });

    bindTransactionRowClicks(container);
  }

  function initWalletModule() {
    subscribeToRates();

    document.addEventListener('easyreferral:auth-changed', (event) => {
      const user = event.detail && event.detail.user;
      if (user) {
        subscribeToTransactions(user.uid);
      } else {
        detachWalletListeners();
      }
      renderWalletView();
      renderTransactionsView();
    });

    document.addEventListener('easyreferral:wallet-updated', () => {
      renderWalletView();
    });

    window.EasyReferralNav.onRouteChange((route) => {
      if (route === 'wallet') renderWalletView();
      if (route === 'transactions') renderTransactionsView();
    });

    renderWalletView();
    renderTransactionsView();
  }

  window.EasyReferralWallet = {
    TRANSACTION_TYPES,
    getRates: () => ({ ...WalletModuleState.rates }),
    getTransactions: () => [...WalletModuleState.transactions],
    buildTransactionListHtml,
    bindTransactionRowClicks,
    renderWalletView,
    renderTransactionsView,
    initWalletModule
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initWalletModule);
  } else {
    initWalletModule();
  }
})();

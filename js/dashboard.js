(function () {
  'use strict';

  const DashboardState = {
    activeTasksCount: 0,
    pendingSubmissionsCount: 0,
    completedTasksCount: 0,
    tasksUnsub: null,
    submissionsUnsub: null
  };

  const QUICK_ACTIONS = [
    { label: 'Buy Diamonds', icon: 'fa-regular fa-gem', route: 'buy-diamonds', tone: 'is-accent' },
    { label: 'Create Task', icon: 'fa-solid fa-circle-plus', route: 'create-task', tone: 'is-primary' },
    { label: 'Find Tasks', icon: 'fa-solid fa-magnifying-glass-dollar', route: 'explore', tone: 'is-success' },
    { label: 'Sell Diamonds', icon: 'fa-solid fa-money-bill-transfer', route: 'sell-diamonds', tone: 'is-warning' },
    { label: 'My Tasks', icon: 'fa-solid fa-list-check', route: 'my-tasks', tone: 'is-primary' },
    { label: 'My Earnings', icon: 'fa-solid fa-sack-dollar', route: 'wallet', tone: 'is-success' },
    { label: 'Transaction History', icon: 'fa-solid fa-clock-rotate-left', route: 'transactions', tone: 'is-primary' },
    { label: 'Notifications', icon: 'fa-regular fa-bell', route: 'notifications', tone: 'is-primary' },
    { label: 'Profile', icon: 'fa-regular fa-user', route: 'profile', tone: 'is-primary' },
    { label: 'Support', icon: 'fa-solid fa-headset', route: 'support', tone: 'is-warning' }
  ];

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function subscribeToUserTaskMetrics(uid) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !uid) return;

    detachDashboardListeners();

    // Active Tasks posted by the user
    DashboardState.tasksUnsub = fb.db
      .collection('tasks')
      .where('posterId', '==', uid)
      .where('status', '==', 'active')
      .onSnapshot(
        (snap) => {
          DashboardState.activeTasksCount = snap.size;
          renderDashboardView();
        },
        (err) => console.error('Dashboard tasks listener error:', err)
      );

    // Submissions made by the user as a worker
    DashboardState.submissionsUnsub = fb.db
      .collection('task_submissions')
      .where('workerId', '==', uid)
      .onSnapshot(
        (snap) => {
          let pending = 0;
let completed = 0;
snap.forEach((doc) => {
  const st = doc.data().status;
  if (st === 'Pending' || st === 'Under Dispute') {
    pending += 1;
  } else if (st === 'Paid' || st === 'Approved by Admin' || st === 'Approved by Poster') {
    completed += 1;
  }
});
          DashboardState.pendingSubmissionsCount = pending;
          DashboardState.completedTasksCount = completed;
          renderDashboardView();
        },
        (err) => console.error('Dashboard submissions listener error:', err)
      );
  }

  function detachDashboardListeners() {
    if (typeof DashboardState.tasksUnsub === 'function') {
      DashboardState.tasksUnsub();
      DashboardState.tasksUnsub = null;
    }
    if (typeof DashboardState.submissionsUnsub === 'function') {
      DashboardState.submissionsUnsub();
      DashboardState.submissionsUnsub = null;
    }
    DashboardState.activeTasksCount = 0;
    DashboardState.pendingSubmissionsCount = 0;
    DashboardState.completedTasksCount = 0;
  }

  function renderDashboardView() {
    const container = document.getElementById('dashboard-content');
    if (!container) return;

    const state = window.EasyReferralApp.state;
    const isLoggedIn = Boolean(state.user);
    const profile = state.profile || {};
    const wallet = state.wallet;
    const rates = window.EasyReferralWallet ? window.EasyReferralWallet.getRates() : { sellRatePkrPerDiamond: 1 };
    const displayName = isLoggedIn
      ? profile.fullName || state.user.displayName || 'Member'
      : 'Welcome to EasyReferral';
    const publicUserId = isLoggedIn
      ? profile.publicUserId || state.user.uid.slice(0, 8).toUpperCase()
      : 'Guest Mode';
    const pkrEquivalent = Math.floor(wallet.availableDiamonds * rates.sellRatePkrPerDiamond);

    const subtitleEl = document.getElementById('dashboard-subtitle');
    if (subtitleEl) {
      subtitleEl.textContent = isLoggedIn
        ? `Welcome back, ${displayName} — manage your Diamonds and referrals`
        : 'Sign in with your free account to earn and spend Diamonds (💎)';
    }

    const recentTransactions = window.EasyReferralWallet
      ? window.EasyReferralWallet.getTransactions().slice(0, 4)
      : [];

    container.innerHTML = `
      <div class="dashboard-stack">
        <!-- Hero Welcome & Balance Banner -->
        <div class="dashboard-hero">
          <div>
            <div class="dashboard-hero-greeting">
              ${isLoggedIn ? 'Welcome Back' : 'Pakistani Referral Marketplace'}
            </div>
            <h2 class="dashboard-hero-name">${escapeHtml(displayName)}</h2>
            <div class="dashboard-hero-meta">
              <span class="hero-chip">
                <i class="fa-solid fa-id-badge" aria-hidden="true"></i>
                <span>${escapeHtml(publicUserId)}</span>
              </span>
              ${
                isLoggedIn
                  ? `<span class="hero-chip">
                      <i class="fa-solid ${state.user.emailVerified ? 'fa-circle-check' : 'fa-clock'}" aria-hidden="true"></i>
                      <span>${state.user.emailVerified ? 'Verified Account' : 'Verify Email'}</span>
                    </span>`
                  : `<button type="button" class="btn btn-white btn-sm" data-navigate="profile">
                      Sign In / Register
                    </button>`
              }
            </div>
          </div>

          <div class="dashboard-hero-balance">
            <div class="hero-balance-label">Available Diamonds</div>
            <div class="hero-balance-value">${window.EasyReferralApp.formatDiamonds(wallet.availableDiamonds)}</div>
            <div class="hero-balance-pkr">≈ ${window.EasyReferralApp.formatPKR(pkrEquivalent)}</div>
          </div>
        </div>

        <!-- 6 Core Metrics Grid -->
        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-card-top">
              <span class="kpi-label">Available Diamonds</span>
              <span class="kpi-icon is-primary"><i class="fa-regular fa-gem" aria-hidden="true"></i></span>
            </div>
            <div>
              <div class="kpi-value">${wallet.availableDiamonds.toLocaleString('en-PK', {minimumFractionDigits: 0, maximumFractionDigits: 2})} 💎</div>
              <div class="kpi-sub">Spendable &amp; withdrawable</div>
            </div>
          </div>

          <div class="kpi-card">
            <div class="kpi-card-top">
              <span class="kpi-label">Held Diamonds</span>
              <span class="kpi-icon is-warning"><i class="fa-solid fa-lock" aria-hidden="true"></i></span>
            </div>
            <div>
              <div class="kpi-value">${wallet.heldDiamonds.toLocaleString('en-PK', {minimumFractionDigits: 0, maximumFractionDigits: 2})} 💎</div>
              <div class="kpi-sub">Reserved in active tasks</div>
            </div>
          </div>

          <div class="kpi-card">
            <div class="kpi-card-top">
              <span class="kpi-label">Total Earned Diamonds</span>
              <span class="kpi-icon is-success"><i class="fa-solid fa-coins" aria-hidden="true"></i></span>
            </div>
            <div>
              <div class="kpi-value">${wallet.earnedDiamonds.toLocaleString('en-PK', {minimumFractionDigits: 0, maximumFractionDigits: 2})} 💎</div>
              <div class="kpi-sub">Lifetime referral earnings</div>
            </div>
          </div>

          <div class="kpi-card">
            <div class="kpi-card-top">
              <span class="kpi-label">Active Tasks</span>
              <span class="kpi-icon is-info"><i class="fa-solid fa-bullhorn" aria-hidden="true"></i></span>
            </div>
            <div>
              <div class="kpi-value">${DashboardState.activeTasksCount.toLocaleString('en-PK')}</div>
              <div class="kpi-sub">Your live posted tasks</div>
            </div>
          </div>

          <div class="kpi-card">
            <div class="kpi-card-top">
              <span class="kpi-label">Pending Submissions</span>
              <span class="kpi-icon is-warning"><i class="fa-solid fa-hourglass-half" aria-hidden="true"></i></span>
            </div>
            <div>
              <div class="kpi-value">${DashboardState.pendingSubmissionsCount.toLocaleString('en-PK')}</div>
              <div class="kpi-sub">Awaiting approval / payout</div>
            </div>
          </div>

          <div class="kpi-card">
            <div class="kpi-card-top">
              <span class="kpi-label">Completed Tasks</span>
              <span class="kpi-icon is-success"><i class="fa-solid fa-circle-check" aria-hidden="true"></i></span>
            </div>
            <div>
              <div class="kpi-value">${DashboardState.completedTasksCount.toLocaleString('en-PK')}</div>
              <div class="kpi-sub">Verified &amp; paid referrals</div>
            </div>
          </div>
        </div>

        <!-- All 10 Dashboard Quick Action Buttons -->
        <div>
          <div class="section-header-row">
            <h2 class="section-heading">Quick Actions</h2>
          </div>
          <div class="quick-actions-grid">
            ${QUICK_ACTIONS.map(
              (item) => `
              <button
                type="button"
                class="quick-action-btn ${item.tone}"
                data-navigate="${escapeHtml(item.route)}"
              >
                <span class="quick-action-icon">
                  <i class="${item.icon}" aria-hidden="true"></i>
                </span>
                <span class="quick-action-label">${escapeHtml(item.label)}</span>
              </button>
            `
            ).join('')}
          </div>
        </div>

        <!-- Recent Wallet Activity -->
        <div class="card">
          <div class="section-header-row">
            <h2 class="section-heading">Recent Wallet Activity</h2>
            <button type="button" class="btn btn-ghost btn-sm" data-navigate="transactions">
              Full Ledger
            </button>
          </div>
          ${
            window.EasyReferralWallet
              ? window.EasyReferralWallet.buildTransactionListHtml(
                  recentTransactions,
                  isLoggedIn
                    ? 'No Diamond activity yet. Buy Diamonds or complete a referral task to get started.'
                    : 'Sign in to track your live Diamond activity.'
                )
              : ''
          }
        </div>
      </div>
    `;

    if (window.EasyReferralWallet) {
      window.EasyReferralWallet.bindTransactionRowClicks(container);
    }
  }

  function initDashboardModule() {
    document.addEventListener('easyreferral:auth-changed', (event) => {
      const user = event.detail && event.detail.user;
      if (user) {
        subscribeToUserTaskMetrics(user.uid);
      } else {
        detachDashboardListeners();
      }
      renderDashboardView();
    });

    document.addEventListener('easyreferral:profile-updated', renderDashboardView);
    document.addEventListener('easyreferral:wallet-updated', renderDashboardView);
    document.addEventListener('easyreferral:transactions-updated', renderDashboardView);

    window.EasyReferralNav.onRouteChange((route) => {
      if (route === 'dashboard') {
        renderDashboardView();
      }
    });

    renderDashboardView();
  }

  window.EasyReferralDashboard = {
    renderDashboardView,
    initDashboardModule
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDashboardModule);
  } else {
    initDashboardModule();
  }
})();

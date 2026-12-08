(function () {
  'use strict';

  const AdminState = {
    isAdmin: false,
    activeTab: 'overview', // 'overview' | 'purchases' | 'withdrawals' | 'disputes' | 'settings'
    metrics: {
      totalUsers: 0,
      activeTasks: 0,
      pendingPurchases: 0,
      pendingWithdrawals: 0,
      openDisputes: 0,
      totalCommissionDiamonds: 0
    },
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

  function isCurrentUserAdmin() {
    const state = window.EasyReferralApp?.state;
    if (!state || !state.user || !state.profile) return false;
    return Boolean(state.profile.isAdmin === true || state.profile.role === 'admin');
  }

  function syncAdminNavVisibility(isAdmin) {
    document.querySelectorAll('[data-admin-only="true"]').forEach((el) => {
      el.classList.toggle('is-hidden', !isAdmin);
    });
  }

  function detachAdminListeners() {
    AdminState.unsubs.forEach((fn) => {
      if (typeof fn === 'function') fn();
    });
    AdminState.unsubs = [];
    AdminState.metrics = {
      totalUsers: 0,
      activeTasks: 0,
      pendingPurchases: 0,
      pendingWithdrawals: 0,
      openDisputes: 0,
      totalCommissionDiamonds: 0
    };
  }

  function subscribeToAdminMetrics() {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !AdminState.isAdmin) return;

    detachAdminListeners();

    const u1 = fb.db.collection('users').onSnapshot(
      (snap) => {
        AdminState.metrics.totalUsers = snap.size;
        if (window.EasyReferralNav.getCurrentRoute() === 'admin' && AdminState.activeTab === 'overview') {
          renderAdminView();
        }
      },
      (err) => console.error('Admin users count error:', err)
    );

    const u2 = fb.db
      .collection('tasks')
      .where('status', '==', 'active')
      .onSnapshot(
        (snap) => {
          AdminState.metrics.activeTasks = snap.size;
          if (window.EasyReferralNav.getCurrentRoute() === 'admin' && AdminState.activeTab === 'overview') {
            renderAdminView();
          }
        },
        (err) => console.error('Admin active tasks count error:', err)
      );

    const u3 = fb.db
      .collection('diamond_purchases')
      .where('status', '==', 'Pending')
      .onSnapshot(
        (snap) => {
          AdminState.metrics.pendingPurchases = snap.size;
          if (window.EasyReferralNav.getCurrentRoute() === 'admin' && AdminState.activeTab === 'overview') {
            renderAdminView();
          }
        },
        (err) => console.error('Admin pending purchases count error:', err)
      );

    const u4 = fb.db
      .collection('withdrawal_requests')
      .where('status', '==', 'Pending')
      .onSnapshot(
        (snap) => {
          AdminState.metrics.pendingWithdrawals = snap.size;
          if (window.EasyReferralNav.getCurrentRoute() === 'admin' && AdminState.activeTab === 'overview') {
            renderAdminView();
          }
        },
        (err) => console.error('Admin pending withdrawals count error:', err)
      );

    const u5 = fb.db
      .collection('disputes')
      .where('status', '==', 'Open')
      .onSnapshot(
        (snap) => {
          AdminState.metrics.openDisputes = snap.size;
          if (window.EasyReferralNav.getCurrentRoute() === 'admin' && AdminState.activeTab === 'overview') {
            renderAdminView();
          }
        },
        (err) => console.error('Admin open disputes count error:', err)
      );

    const u6 = fb.db.collection('platform_revenue').onSnapshot(
      (snap) => {
        let totalComm = 0;
        snap.forEach((doc) => {
          totalComm += Number(doc.data().commissionDiamonds || 0);
        });
        AdminState.metrics.totalCommissionDiamonds = totalComm;
        if (window.EasyReferralNav.getCurrentRoute() === 'admin' && AdminState.activeTab === 'overview') {
          renderAdminView();
        }
      },
      (err) => console.error('Admin revenue sum error:', err)
    );

    AdminState.unsubs = [u1, u2, u3, u4, u5, u6];
  }

  function renderAdminOverviewHtml() {
    const m = AdminState.metrics;
    const estPkr = Math.round(m.totalCommissionDiamonds * 1);

    return `
      <div class="admin-kpi-grid">
        <div class="admin-kpi-card">
          <span class="admin-kpi-label">Total Users</span>
          <span class="admin-kpi-value">${m.totalUsers.toLocaleString('en-PK')}</span>
          <span class="admin-kpi-sub">Registered accounts</span>
        </div>

        <div class="admin-kpi-card">
          <span class="admin-kpi-label">Active Tasks</span>
          <span class="admin-kpi-value">${m.activeTasks.toLocaleString('en-PK')}</span>
          <span class="admin-kpi-sub">Live referral campaigns</span>
        </div>

        <div class="admin-kpi-card">
          <span class="admin-kpi-label">Pending Buy Requests</span>
          <span class="admin-kpi-value">${m.pendingPurchases.toLocaleString('en-PK')}</span>
          <span class="admin-kpi-sub">JazzCash screenshot reviews</span>
        </div>

        <div class="admin-kpi-card">
          <span class="admin-kpi-label">Pending Withdrawals</span>
          <span class="admin-kpi-value">${m.pendingWithdrawals.toLocaleString('en-PK')}</span>
          <span class="admin-kpi-sub">Payout requests awaiting action</span>
        </div>

        <div class="admin-kpi-card">
          <span class="admin-kpi-label">Open Disputes</span>
          <span class="admin-kpi-value">${m.openDisputes.toLocaleString('en-PK')}</span>
          <span class="admin-kpi-sub">Submission disputes to resolve</span>
        </div>

        <div class="admin-kpi-card">
          <span class="admin-kpi-label">Platform Revenue</span>
          <span class="admin-kpi-value">${m.totalCommissionDiamonds.toLocaleString('en-PK')} 💎</span>
          <span class="admin-kpi-sub">Approx. ${window.EasyReferralApp.formatPKR(estPkr)} commission</span>
        </div>
      </div>
    `;
  }

  function renderAdminView() {
    const container = document.getElementById('admin-content');
    if (!container) return;

    const state = window.EasyReferralApp.state;
    const authorized = isCurrentUserAdmin();
    AdminState.isAdmin = authorized;
    syncAdminNavVisibility(authorized);

    if (!state.user || !authorized) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i></div>
          <h2 class="empty-state-title">Admin Access Restricted</h2>
          <p class="empty-state-text">This control center is restricted to verified administrators with <code>isAdmin: true</code> in Firestore.</p>
          <button type="button" class="btn btn-primary btn-sm" data-navigate="dashboard">
            Return to Dashboard
          </button>
        </div>
      `;
      return;
    }

    const tabs = [
      { id: 'overview', label: 'Overview', icon: 'fa-chart-line' },
      { id: 'purchases', label: 'Buy Requests', icon: 'fa-gem' },
      { id: 'withdrawals', label: 'Withdrawals', icon: 'fa-money-bill-transfer' },
      { id: 'disputes', label: 'Disputes', icon: 'fa-scale-balanced' },
      { id: 'settings', label: 'Settings', icon: 'fa-sliders' }
    ];

    let tabBody = '';
    if (AdminState.activeTab === 'purchases' && typeof window.EasyReferralAdminQueues?.renderBuyRequestsTab === 'function') {
      tabBody = window.EasyReferralAdminQueues.renderBuyRequestsTab();
    } else if (AdminState.activeTab === 'withdrawals' && typeof window.EasyReferralAdminQueues?.renderWithdrawalsTab === 'function') {
      tabBody = window.EasyReferralAdminQueues.renderWithdrawalsTab();
    } else if (AdminState.activeTab === 'disputes' && typeof window.EasyReferralAdminQueues?.renderDisputesTab === 'function') {
      tabBody = window.EasyReferralAdminQueues.renderDisputesTab();
    } else if (AdminState.activeTab === 'settings' && typeof window.EasyReferralAdminQueues?.renderSettingsTab === 'function') {
      tabBody = window.EasyReferralAdminQueues.renderSettingsTab();
    } else {
      tabBody = renderAdminOverviewHtml();
    }

    container.innerHTML = `
      <div class="admin-shell">
        <div class="admin-header-strip">
          <div>
            <div class="admin-header-title">EasyReferral Admin Control Center</div>
            <div class="admin-header-sub">Signed in as ${escapeHtml(state.profile?.fullName || state.user.email || 'Admin')} • Verified Admin Privilege</div>
          </div>
          <span class="badge badge-success"><i class="fa-solid fa-lock" aria-hidden="true"></i> Verified Admin</span>
        </div>

        <div class="admin-tabs-bar" role="tablist" aria-label="Admin sections">
          ${tabs
            .map(
              (t) => `
              <button
                type="button"
                class="admin-tab-btn ${AdminState.activeTab === t.id ? 'is-active' : ''}"
                data-admin-tab="${escapeHtml(t.id)}"
              >
                <i class="fa-solid ${escapeHtml(t.icon)}" aria-hidden="true"></i>
                <span>${escapeHtml(t.label)}</span>
              </button>
            `
            )
            .join('')}
        </div>

        <div id="admin-tab-body">${tabBody}</div>
      </div>
    `;

    container.querySelectorAll('[data-admin-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        AdminState.activeTab = btn.getAttribute('data-admin-tab') || 'overview';
        renderAdminView();
        document.dispatchEvent(
          new CustomEvent('easyreferral:admin-tab-changed', {
            detail: { tab: AdminState.activeTab }
          })
        );
      });
    });

    document.dispatchEvent(
      new CustomEvent('easyreferral:admin-rendered', {
        detail: { tab: AdminState.activeTab }
      })
    );
  }

  function handleAuthOrProfileChange() {
    const authorized = isCurrentUserAdmin();
    const wasAdmin = AdminState.isAdmin;
    AdminState.isAdmin = authorized;
    syncAdminNavVisibility(authorized);

    if (authorized && !wasAdmin) {
      subscribeToAdminMetrics();
      document.dispatchEvent(new CustomEvent('easyreferral:admin-authorized'));
    } else if (!authorized) {
      detachAdminListeners();
      document.dispatchEvent(new CustomEvent('easyreferral:admin-revoked'));
      if (window.EasyReferralNav.getCurrentRoute() === 'admin') {
        window.EasyReferralNav.navigateTo('dashboard');
      }
    }

    if (window.EasyReferralNav.getCurrentRoute() === 'admin') {
      renderAdminView();
    }
  }

  function initAdminModule() {
    document.addEventListener('easyreferral:auth-changed', handleAuthOrProfileChange);
    document.addEventListener('easyreferral:profile-updated', handleAuthOrProfileChange);

    window.EasyReferralNav.onRouteChange((route) => {
      if (route === 'admin') {
        if (!isCurrentUserAdmin()) {
          window.EasyReferralApp.showToast('Admin access is required to open this page.', 'warning');
          window.EasyReferralNav.navigateTo('dashboard');
          return;
        }
        renderAdminView();
      }
    });

    handleAuthOrProfileChange();
  }

  window.EasyReferralAdmin = {
    isCurrentUserAdmin,
    getActiveTab: () => AdminState.activeTab,
    setActiveTab: (tab) => {
      AdminState.activeTab = tab;
      renderAdminView();
    },
    renderAdminView,
    initAdminModule
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAdminModule);
  } else {
    initAdminModule();
  }
})();

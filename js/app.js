(function () {
  'use strict';

  const AppState = {
    user: null,
    profile: null,
    isAdmin: false,
    wallet: {
      availableDiamonds: 0,
      heldDiamonds: 0,
      earnedDiamonds: 0,
      spentDiamonds: 0
    },
    unreadNotifications: 0,
    confirmCallback: null
  };

  async function loadComponent(mountId, url) {
    const mount = document.getElementById(mountId);
    if (!mount) return;
    try {
      const response = await fetch(url, { cache: 'no-cache' });
      if (!response.ok) {
        throw new Error(`Failed to load component ${url} (${response.status})`);
      }
      mount.innerHTML = await response.text();
    } catch (error) {
      console.error(error);
      mount.innerHTML = `<div class="empty-state"><p class="empty-state-text">Unable to load interface component (${url}).</p></div>`;
    }
  }

  function setLoading(isLoading, message = 'Loading EasyReferral...') {
    const loader = document.getElementById('global-loader');
    const textEl = document.getElementById('global-loader-text');
    if (!loader) return;
    if (textEl) textEl.textContent = message;
    loader.classList.toggle('is-hidden', !isLoading);
  }

  function showToast(message, variant = 'info', durationMs = 3400) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast-item is-${variant}`;
    toast.setAttribute('role', 'status');

    const textSpan = document.createElement('span');
    textSpan.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
    closeBtn.addEventListener('click', () => toast.remove());

    toast.appendChild(textSpan);
    toast.appendChild(closeBtn);
    container.appendChild(toast);

    if (durationMs > 0) {
      window.setTimeout(() => {
        if (toast.isConnected) toast.remove();
      }, durationMs);
    }
  }

  function openConfirmModal(options = {}) {
    const modal = document.getElementById('confirm-modal');
    const titleEl = document.getElementById('confirm-modal-title');
    const msgEl = document.getElementById('confirm-modal-message');
    const okBtn = document.getElementById('confirm-modal-ok');
    if (!modal) return Promise.resolve(false);

    if (titleEl) titleEl.textContent = options.title || 'Confirm Action';
    if (msgEl) msgEl.textContent = options.message || 'Are you sure you want to continue?';
    if (okBtn) {
      okBtn.textContent = options.confirmText || 'Confirm';
      okBtn.className = `btn ${options.danger ? 'btn-danger' : 'btn-primary'}`;
    }

    modal.classList.remove('is-hidden');

    return new Promise((resolve) => {
      AppState.confirmCallback = (confirmed) => {
        modal.classList.add('is-hidden');
        AppState.confirmCallback = null;
        resolve(Boolean(confirmed));
      };
    });
  }

  function openDetailModal(options = {}) {
    const modal = document.getElementById('detail-modal');
    const titleEl = document.getElementById('detail-modal-title');
    const bodyEl = document.getElementById('detail-modal-body');
    const footerEl = document.getElementById('detail-modal-footer');
    if (!modal) return;

    if (titleEl) titleEl.textContent = options.title || 'Details';
    if (bodyEl) {
      if (options.html !== undefined) {
        bodyEl.innerHTML = options.html;
      } else {
        bodyEl.textContent = options.text || '';
      }
    }
    if (footerEl && options.footerHtml !== undefined) {
      footerEl.innerHTML = options.footerHtml;
    }
    modal.classList.remove('is-hidden');
  }

  function closeDetailModal() {
    const modal = document.getElementById('detail-modal');
    if (modal) modal.classList.add('is-hidden');
  }

  function formatDiamonds(amount) {
    const num = Number(amount || 0);
    return `${num.toLocaleString('en-PK')} 💎`;
  }

  function formatPKR(amount) {
    const num = Number(amount || 0);
    return `Rs. ${num.toLocaleString('en-PK')}`;
  }

  function getInitials(name) {
    if (!name || typeof name !== 'string') return 'ER';
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase() || 'ER';
  }

  function syncShellHeaderAndSidebar() {
    const displayName = (AppState.profile && AppState.profile.fullName) || 'Guest User';
    const initials = getInitials(displayName);

    const headerDiamonds = document.getElementById('header-available-diamonds');
    if (headerDiamonds) {
      headerDiamonds.textContent = Number(AppState.wallet.availableDiamonds || 0).toLocaleString('en-PK');
    }

    const badge = document.getElementById('notification-badge');
    if (badge) {
      const count = Number(AppState.unreadNotifications || 0);
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.classList.toggle('is-hidden', count <= 0);
    }

    const headerInitials = document.getElementById('header-user-initials');
    if (headerInitials) headerInitials.textContent = initials;

    const sidebarInitials = document.getElementById('sidebar-user-initials');
    if (sidebarInitials) sidebarInitials.textContent = initials;

    const sidebarName = document.getElementById('sidebar-user-name');
    if (sidebarName) sidebarName.textContent = displayName;

    const sidebarStatus = document.getElementById('sidebar-user-status');
    if (sidebarStatus) {
      sidebarStatus.textContent = AppState.user
        ? (AppState.profile && AppState.profile.phoneNumber) || 'Verified Member'
        : 'Sign in to earn & post';
    }

    const adminLink = document.getElementById('sidebar-admin-link');
    if (adminLink) {
      adminLink.classList.toggle('is-hidden', !AppState.isAdmin);
    }

    const authLabel = document.getElementById('sidebar-auth-label');
    if (authLabel) {
      authLabel.textContent = AppState.user ? 'Sign Out' : 'Sign In / Register';
    }
  }

  function renderPhase1PlaceholderViews() {
    const placeholders = {
      'dashboard-content': {
        icon: 'fa-solid fa-gauge-high',
        title: 'Phase 1 Shell Ready — Dashboard',
        text: 'Layout, bottom navigation, sidebar, modals, and toast system are active. Wallet metrics and live dashboard widgets arrive in Phase 2 & Phase 3.',
        actionRoute: 'explore',
        actionLabel: 'Browse Tasks'
      },
      'explore-content': {
        icon: 'fa-solid fa-magnifying-glass',
        title: 'Worker Task Marketplace',
        text: 'Available referral tasks and worker reward cards will populate here in Phase 6.',
        actionRoute: 'dashboard',
        actionLabel: 'Back to Dashboard'
      },
      'my-tasks-content': {
        icon: 'fa-solid fa-list-check',
        title: 'My Tasks & Submissions',
        text: 'Poster task management, worker approvals, and submission history will connect in Phases 7–8.',
        actionRoute: 'create-task',
        actionLabel: 'Create a Task'
      },
      'wallet-content': {
        icon: 'fa-solid fa-wallet',
        title: 'Diamond Wallet',
        text: 'Available, Held, Earned, and Spent Diamond balances and transaction history will load in Phase 3.',
        actionRoute: 'buy-diamonds',
        actionLabel: 'Buy Diamonds'
      },
      'buy-diamonds-content': {
        icon: 'fa-regular fa-gem',
        title: 'Buy Diamonds (JazzCash)',
        text: 'Purchase Diamonds in PKR and submit JazzCash proof starting in Phase 4.',
        actionRoute: 'wallet',
        actionLabel: 'View Wallet'
      },
      'sell-diamonds-content': {
        icon: 'fa-solid fa-money-bill-transfer',
        title: 'Sell Diamonds',
        text: 'Convert Diamonds into PKR via JazzCash starting in Phase 11.',
        actionRoute: 'wallet',
        actionLabel: 'View Wallet'
      },
      'create-task-content': {
        icon: 'fa-solid fa-circle-plus',
        title: 'Create Referral Task',
        text: 'Task creation form and atomic Diamond hold calculation will activate in Phase 5.',
        actionRoute: 'dashboard',
        actionLabel: 'Back to Dashboard'
      },
      'transactions-content': {
        icon: 'fa-solid fa-clock-rotate-left',
        title: 'Transaction History',
        text: 'Every Diamond purchase, hold, refund, reward, sale, and adjustment will appear here.',
        actionRoute: 'wallet',
        actionLabel: 'Back to Wallet'
      },
      'notifications-content': {
        icon: 'fa-regular fa-bell',
        title: 'Notifications',
        text: 'In-app alerts and Firebase Cloud Messaging updates will activate in Phase 13.',
        actionRoute: 'dashboard',
        actionLabel: 'Back to Dashboard'
      },
      'profile-content': {
        icon: 'fa-regular fa-user',
        title: 'Account & Phone OTP Authentication',
        text: 'Pakistani phone registration, OTP verification, and profile editing will be built in Phase 2.',
        actionRoute: 'dashboard',
        actionLabel: 'Back to Dashboard'
      },
      'support-content': {
        icon: 'fa-solid fa-headset',
        title: 'Support & Disputes',
        text: 'Dispute submission and resolution tracking will be built in Phase 10.',
        actionRoute: 'dashboard',
        actionLabel: 'Back to Dashboard'
      },
      'admin-content': {
        icon: 'fa-solid fa-shield-halved',
        title: 'Admin Panel',
        text: 'Role-protected administration console will be built in Phase 9, Phase 12, and Phase 14.',
        actionRoute: 'dashboard',
        actionLabel: 'Back to Dashboard'
      }
    };

    Object.entries(placeholders).forEach(([containerId, cfg]) => {
      const container = document.getElementById(containerId);
      if (!container || container.children.length > 0) return;

      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i class="${cfg.icon}" aria-hidden="true"></i></div>
          <h2 class="empty-state-title">${cfg.title}</h2>
          <p class="empty-state-text">${cfg.text}</p>
          <button type="button" class="btn btn-primary btn-sm" data-navigate="${cfg.actionRoute}">
            ${cfg.actionLabel}
          </button>
        </div>
      `;
    });
  }

  function bindGlobalActions() {
    document.addEventListener('click', (event) => {
      const actionEl = event.target.closest('[data-action]');
      if (!actionEl) return;

      const action = actionEl.getAttribute('data-action');
      switch (action) {
        case 'toggle-sidebar': {
          const mount = document.getElementById('app-sidebar-mount');
          const isOpen = mount && mount.classList.contains('is-open');
          window.EasyReferralNav.setSidebarOpen(!isOpen);
          break;
        }
        case 'close-sidebar': {
          window.EasyReferralNav.setSidebarOpen(false);
          break;
        }
        case 'cancel-confirm-modal': {
          if (typeof AppState.confirmCallback === 'function') {
            AppState.confirmCallback(false);
          }
          break;
        }
        case 'accept-confirm-modal': {
          if (typeof AppState.confirmCallback === 'function') {
            AppState.confirmCallback(true);
          }
          break;
        }
        case 'close-detail-modal': {
          closeDetailModal();
          break;
        }
        case 'auth-toggle': {
          if (AppState.user && typeof window.EasyReferralAuth?.signOutUser === 'function') {
            window.EasyReferralAuth.signOutUser();
          } else {
            window.EasyReferralNav.navigateTo('profile');
          }
          break;
        }
        case 'refresh-explore': {
          if (typeof window.EasyReferralTasks?.loadExploreTasks === 'function') {
            window.EasyReferralTasks.loadExploreTasks();
          } else {
            showToast('Explore marketplace will connect in Phase 6.', 'info');
          }
          break;
        }
        case 'mark-all-notifications-read': {
          if (typeof window.EasyReferralNotifications?.markAllRead === 'function') {
            window.EasyReferralNotifications.markAllRead();
          } else {
            showToast('Notifications module loads in Phase 13.', 'info');
          }
          break;
        }
        default:
          break;
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        window.EasyReferralNav.setSidebarOpen(false);
        closeDetailModal();
        if (typeof AppState.confirmCallback === 'function') {
          AppState.confirmCallback(false);
        }
      }
    });
  }

  async function initApp() {
    setLoading(true, 'Initializing EasyReferral...');

    await Promise.all([
      loadComponent('app-header-mount', 'components/header.html'),
      loadComponent('app-sidebar-mount', 'components/sidebar.html'),
      loadComponent('app-bottom-nav-mount', 'components/bottom-nav.html'),
      loadComponent('app-modals-mount', 'components/modals.html')
    ]);

    renderPhase1PlaceholderViews();
    bindGlobalActions();
    syncShellHeaderAndSidebar();
    window.EasyReferralNav.initNavigation();

    setLoading(false);
  }

  window.EasyReferralApp = {
    state: AppState,
    setLoading,
    showToast,
    openConfirmModal,
    openDetailModal,
    closeDetailModal,
    formatDiamonds,
    formatPKR,
    getInitials,
    syncShellHeaderAndSidebar,
    initApp
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})();

(function () {
  'use strict';

  const ROUTES = [
    'dashboard',
    'explore',
    'my-tasks',
    'wallet',
    'buy-diamonds',
    'sell-diamonds',
    'create-task',
    'transactions',
    'notifications',
    'profile',
    'support',
    'admin'
  ];

  const BOTTOM_NAV_MAP = {
    dashboard: 'dashboard',
    explore: 'explore',
    'my-tasks': 'my-tasks',
    'create-task': 'my-tasks',
    wallet: 'wallet',
    'buy-diamonds': 'wallet',
    'sell-diamonds': 'wallet',
    transactions: 'wallet',
    profile: 'profile',
    notifications: 'profile',
    support: 'profile',
    admin: 'profile'
  };

  const listeners = new Set();
  let currentRoute = 'dashboard';

  function normalizeRoute(route) {
    if (!route || typeof route !== 'string') return 'dashboard';
    const cleaned = route.replace(/^#/, '').trim().toLowerCase();
    return ROUTES.includes(cleaned) ? cleaned : 'dashboard';
  }

  function setSidebarOpen(open) {
    const mount = document.getElementById('app-sidebar-mount');
    const backdrop = document.getElementById('sidebar-backdrop');
    const toggleBtn = document.getElementById('btn-menu-toggle');
    if (!mount) return;

    const shouldOpen = Boolean(open) && window.innerWidth < 1024;
    mount.classList.toggle('is-open', shouldOpen);
    if (backdrop) {
      backdrop.classList.toggle('is-hidden', !shouldOpen);
    }
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', String(shouldOpen));
    }
  }

  function updateActiveNavIndicators(route) {
    const bottomKey = BOTTOM_NAV_MAP[route] || 'dashboard';

    document.querySelectorAll('.bottom-nav-item').forEach((item) => {
      const key = item.getAttribute('data-nav-key');
      item.classList.toggle('is-active', key === bottomKey);
    });

    document.querySelectorAll('.sidebar-link').forEach((link) => {
      const key = link.getAttribute('data-nav-key');
      link.classList.toggle('is-active', key === route);
    });
  }

  function navigateTo(targetRoute, options = {}) {
    const route = normalizeRoute(targetRoute);
    const previousRoute = currentRoute;
    currentRoute = route;

    document.querySelectorAll('.app-view').forEach((section) => {
      const viewRoute = section.getAttribute('data-route');
      section.classList.toggle('is-active', viewRoute === route);
    });

    updateActiveNavIndicators(route);
    setSidebarOpen(false);

    if (options.updateHash !== false) {
      const nextHash = `#${route}`;
      if (window.location.hash !== nextHash) {
        history.pushState({ route }, '', nextHash);
      }
    }

    if (options.scrollTop !== false) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    listeners.forEach((cb) => {
      try {
        cb(route, previousRoute, options.params || null);
      } catch (err) {
        console.error('Navigation listener error:', err);
      }
    });
  }

  function getCurrentRoute() {
    return currentRoute;
  }

  function onRouteChange(callback) {
    if (typeof callback === 'function') {
      listeners.add(callback);
    }
    return () => listeners.delete(callback);
  }

  function initNavigation() {
    document.addEventListener('click', (event) => {
      const navTrigger = event.target.closest('[data-navigate]');
      if (navTrigger) {
        event.preventDefault();
        const route = navTrigger.getAttribute('data-navigate');
        const paramId = navTrigger.getAttribute('data-param-id') || null;
        navigateTo(route, { params: paramId ? { id: paramId } : null });
      }
    });

    window.addEventListener('popstate', (event) => {
      const stateRoute = event.state && event.state.route;
      const hashRoute = window.location.hash;
      navigateTo(stateRoute || hashRoute || 'dashboard', { updateHash: false });
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth >= 1024) {
        setSidebarOpen(false);
      }
    });

    const initialRoute = normalizeRoute(window.location.hash || 'dashboard');
    navigateTo(initialRoute, { updateHash: true, scrollTop: false });
  }

  window.EasyReferralNav = {
    ROUTES,
    navigateTo,
    getCurrentRoute,
    onRouteChange,
    setSidebarOpen,
    initNavigation
  };
})();

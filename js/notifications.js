(function () {
  'use strict';

  const NotifState = {
    items: [],
    unreadCount: 0,
    unsub: null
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

  function syncUnreadBadgeUi() {
    const count = NotifState.unreadCount;
    document.querySelectorAll('[data-notif-badge]').forEach((el) => {
      el.textContent = count > 99 ? '99+' : String(count);
      el.classList.toggle('is-hidden', count <= 0);
    });
  }

  function subscribeToNotifications(uid) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !uid) return;

    if (typeof NotifState.unsub === 'function') {
      NotifState.unsub();
    }

    NotifState.unsub = fb.db
      .collection('notifications')
      .where('userId', '==', uid)
      .orderBy('createdAt', 'desc')
      .limit(60)
      .onSnapshot(
        (snap) => {
          NotifState.items = snap.docs.map((doc) => ({
            id: doc.id,
            ...doc.data()
          }));
          NotifState.unreadCount = NotifState.items.filter((n) => !n.read).length;
          syncUnreadBadgeUi();

          if (window.EasyReferralNav.getCurrentRoute() === 'notifications') {
            renderNotificationsView();
          }
        },
        (err) => console.error('Notifications listener error:', err)
      );
  }

  function detachNotificationsListener() {
    if (typeof NotifState.unsub === 'function') {
      NotifState.unsub();
      NotifState.unsub = null;
    }
    NotifState.items = [];
    NotifState.unreadCount = 0;
    syncUnreadBadgeUi();
  }

  async function markNotificationRead(notifId) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !notifId) return;
    try {
      await fb.db.collection('notifications').doc(notifId).update({ read: true });
    } catch (err) {
      console.error('Mark notification read failed:', err);
    }
  }

  async function markAllNotificationsRead() {
    const fb = window.EasyReferralFirebase;
    const state = window.EasyReferralApp.state;
    if (!fb || !fb.db || !state.user) return;

    const unread = NotifState.items.filter((n) => !n.read);
    if (unread.length === 0) {
      window.EasyReferralApp.showToast('All notifications are already read.', 'info');
      return;
    }

    try {
      const batch = fb.db.batch();
      unread.forEach((item) => {
        const ref = fb.db.collection('notifications').doc(item.id);
        batch.update(ref, { read: true });
      });
      await batch.commit();
      window.EasyReferralApp.showToast('Marked all notifications as read.', 'success');
    } catch (err) {
      console.error('Mark all read failed:', err);
      window.EasyReferralApp.showToast('Unable to mark notifications read.', 'danger');
    }
  }

  function handleNotificationClick(notif) {
    if (!notif) return;
    if (!notif.read) {
      markNotificationRead(notif.id);
    }

    switch (notif.type) {
      case 'purchase_approved':
      case 'purchase_rejected':
        window.EasyReferralNav.navigateTo('buy-diamonds');
        break;
      case 'withdrawal_pending':
      case 'withdrawal_paid':
      case 'withdrawal_rejected':
        window.EasyReferralNav.navigateTo('sell-diamonds');
        break;
      case 'new_submission':
      case 'submission_approved':
      case 'submission_rejected':
      case 'task_published':
      case 'task_refund':
        window.EasyReferralNav.navigateTo('my-tasks');
        break;
      case 'dispute_opened':
      case 'dispute_approved':
      case 'dispute_rejected':
      case 'dispute_resolved_poster':
        window.EasyReferralNav.navigateTo('support');
        break;
      default:
        window.EasyReferralNav.navigateTo('wallet');
        break;
    }
  }

  function renderNotificationsView() {
    const container = document.getElementById('notifications-content');
    if (!container) return;

    const state = window.EasyReferralApp.state;
    if (!state.user) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i class="fa-regular fa-bell" aria-hidden="true"></i></div>
          <h2 class="empty-state-title">Sign In to View Notifications</h2>
          <p class="empty-state-text">Sign in to receive real-time alerts for task approvals, payments, and disputes.</p>
          <button type="button" class="btn btn-primary" data-navigate="profile">
            Sign In / Register
          </button>
        </div>
      `;
      return;
    }

    if (NotifState.items.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i class="fa-regular fa-bell-slash" aria-hidden="true"></i></div>
          <h2 class="empty-state-title">No Notifications Yet</h2>
          <p class="empty-state-text">Updates on your Diamond purchases, task submissions, payouts, and disputes will appear here.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="notif-list">
        ${NotifState.items
          .map(
            (n) => `
            <div
              class="notif-card ${!n.read ? 'is-unread' : ''}"
              data-notif-id="${escapeHtml(n.id)}"
            >
              <div>
                <div class="notif-card-title">${escapeHtml(n.title || 'Update')}</div>
                <div class="notif-card-msg">${escapeHtml(n.message || '')}</div>
                <div class="notif-card-time">${escapeHtml(formatDateTime(n.createdAt))}</div>
              </div>
              <span class="badge ${!n.read ? 'badge-primary' : 'badge-info'}">
                ${!n.read ? 'Unread' : 'Read'}
              </span>
            </div>
          `
          )
          .join('')}
      </div>
    `;

    container.querySelectorAll('[data-notif-id]').forEach((card) => {
      card.addEventListener('click', () => {
        const id = card.getAttribute('data-notif-id');
        const found = NotifState.items.find((x) => x.id === id);
        if (found) handleNotificationClick(found);
      });
    });
  }

  function initNotificationsModule() {
    document.getElementById('btn-mark-all-read')?.addEventListener('click', () => {
      markAllNotificationsRead();
    });

    document.addEventListener('easyreferral:auth-changed', (event) => {
      const user = event.detail && event.detail.user;
      if (user) {
        subscribeToNotifications(user.uid);
      } else {
        detachNotificationsListener();
      }
      if (window.EasyReferralNav.getCurrentRoute() === 'notifications') {
        renderNotificationsView();
      }
    });

    window.EasyReferralNav.onRouteChange((route) => {
      if (route === 'notifications') {
        renderNotificationsView();
      }
    });

    if (window.EasyReferralNav.getCurrentRoute() === 'notifications') {
      renderNotificationsView();
    }
  }

  window.EasyReferralNotifications = {
    getUnreadCount: () => NotifState.unreadCount,
    markNotificationRead,
    markAllNotificationsRead,
    renderNotificationsView,
    initNotificationsModule
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initNotificationsModule);
  } else {
    initNotificationsModule();
  }
})();

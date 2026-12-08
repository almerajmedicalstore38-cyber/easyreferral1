(function () {
  'use strict';

  const AuthModuleState = {
    activeTab: 'login', // 'login' | 'register' | 'reset'
    resendTimerId: null,
    resendSecondsLeft: 0,
    profileUnsubscribe: null,
    walletUnsubscribe: null
  };

  function isValidEmail(email) {
    if (!email || typeof email !== 'string') return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
  }

  /**
   * Normalizes Pakistani mobile numbers into +923XXXXXXXXX format.
   * Accepts: 03001234567, 3001234567, +923001234567, 00923001234567
   */
  function normalizePakistaniPhone(rawInput) {
    if (!rawInput || typeof rawInput !== 'string') return null;
    const digitsOnly = rawInput.replace(/[\s\-().]/g, '');

    let localPart = '';
    if (digitsOnly.startsWith('+92')) {
      localPart = digitsOnly.slice(3);
    } else if (digitsOnly.startsWith('0092')) {
      localPart = digitsOnly.slice(4);
    } else if (digitsOnly.startsWith('92') && digitsOnly.length === 12) {
      localPart = digitsOnly.slice(2);
    } else if (digitsOnly.startsWith('0')) {
      localPart = digitsOnly.slice(1);
    } else {
      localPart = digitsOnly;
    }

    if (!/^3[0-9]{9}$/.test(localPart)) {
      return null;
    }

    return `+92${localPart}`;
  }

  function generateUniqueUserId(uid) {
    const clean = (uid || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const prefix = clean.slice(0, 4) || 'USER';
    const suffix = Math.floor(1000 + Math.random() * 9000);
    return `ER-${prefix}${suffix}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTimestamp(ts) {
    if (!ts) return 'Just now';
    const date = typeof ts.toDate === 'function' ? ts.toDate() : new Date(ts);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString('en-PK', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  }

  function mapFirebaseAuthError(error) {
    const code = (error && error.code) || '';
    switch (code) {
      case 'auth/email-already-in-use':
        return 'This email is already registered. Please sign in instead.';
      case 'auth/invalid-email':
        return 'Please enter a valid email address.';
      case 'auth/weak-password':
        return 'Password is too weak. Use at least 6 characters.';
      case 'auth/user-not-found':
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        return 'Incorrect email or password. Please check and try again.';
      case 'auth/too-many-requests':
        return 'Too many attempts. Please wait a few minutes and try again.';
      case 'auth/network-request-failed':
        return 'Network error. Please check your internet connection.';
      default:
        return (error && error.message) || 'Authentication failed. Please try again.';
    }
  }

  function showAuthFormError(message) {
    const banner = document.getElementById('auth-error-banner');
    if (!banner) return;
    if (!message) {
      banner.classList.add('is-hidden');
      banner.textContent = '';
      return;
    }
    banner.innerHTML = `<i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i><span>${escapeHtml(message)}</span>`;
    banner.classList.remove('is-hidden');
  }

  function startResendCountdown(seconds = 60) {
    if (AuthModuleState.resendTimerId) {
      window.clearInterval(AuthModuleState.resendTimerId);
    }
    AuthModuleState.resendSecondsLeft = seconds;
    updateResendButtonUI();

    AuthModuleState.resendTimerId = window.setInterval(() => {
      AuthModuleState.resendSecondsLeft -= 1;
      if (AuthModuleState.resendSecondsLeft <= 0) {
        window.clearInterval(AuthModuleState.resendTimerId);
        AuthModuleState.resendTimerId = null;
        AuthModuleState.resendSecondsLeft = 0;
      }
      updateResendButtonUI();
    }, 1000);
  }

  function updateResendButtonUI() {
    const btn = document.getElementById('btn-resend-verification');
    if (!btn) return;
    if (AuthModuleState.resendSecondsLeft > 0) {
      btn.disabled = true;
      btn.textContent = `Resend Email in ${AuthModuleState.resendSecondsLeft}s`;
    } else {
      btn.disabled = false;
      btn.textContent = 'Resend Verification Email';
    }
  }

  async function registerWithEmail({ fullName, email, phone, password }) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.isConfigured) {
      showAuthFormError('Firebase is not configured yet. Update js/firebase-config.js first.');
      return;
    }

    const cleanName = (fullName || '').trim();
    const cleanEmail = (email || '').trim().toLowerCase();
    const normalizedPhone = normalizePakistaniPhone(phone);

    if (cleanName.length < 3 || cleanName.length > 60) {
      showAuthFormError('Full name must be between 3 and 60 characters.');
      return;
    }
    if (!isValidEmail(cleanEmail)) {
      showAuthFormError('Enter a valid email address.');
      return;
    }
    if (!normalizedPhone) {
      showAuthFormError('Enter a valid Pakistani mobile number (e.g., 03001234567).');
      return;
    }
    if (!password || password.length < 6) {
      showAuthFormError('Password must be at least 6 characters long.');
      return;
    }

    showAuthFormError('');
    window.EasyReferralApp.setLoading(true, 'Creating your EasyReferral account...');

    try {
      const credential = await fb.auth.createUserWithEmailAndPassword(cleanEmail, password);
      const user = credential.user;

      await user.updateProfile({ displayName: cleanName });

      await ensureUserAndWalletDocuments(user, {
        fullName: cleanName,
        email: cleanEmail,
        phoneNumber: normalizedPhone
      });

      await user.sendEmailVerification();
      startResendCountdown(60);

      window.EasyReferralApp.showToast(
        'Account created! Verification link sent to your email.',
        'success',
        5000
      );
      renderProfileRoute();
    } catch (error) {
      console.error('Registration failed:', error);
      showAuthFormError(mapFirebaseAuthError(error));
    } finally {
      window.EasyReferralApp.setLoading(false);
    }
  }

  async function loginWithEmail({ email, password }) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.isConfigured) {
      showAuthFormError('Firebase is not configured yet. Update js/firebase-config.js first.');
      return;
    }

    const cleanEmail = (email || '').trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      showAuthFormError('Enter a valid email address.');
      return;
    }
    if (!password) {
      showAuthFormError('Enter your account password.');
      return;
    }

    showAuthFormError('');
    window.EasyReferralApp.setLoading(true, 'Signing in to EasyReferral...');

    try {
      const credential = await fb.auth.signInWithEmailAndPassword(cleanEmail, password);
      await ensureUserAndWalletDocuments(credential.user);

      window.EasyReferralApp.showToast('Signed in successfully!', 'success');
      window.EasyReferralNav.navigateTo('dashboard');
    } catch (error) {
      console.error('Login failed:', error);
      showAuthFormError(mapFirebaseAuthError(error));
    } finally {
      window.EasyReferralApp.setLoading(false);
    }
  }

  async function sendPasswordReset(email) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.isConfigured) {
      showAuthFormError('Firebase is not configured yet.');
      return;
    }

    const cleanEmail = (email || '').trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      showAuthFormError('Enter your registered email address first.');
      return;
    }

    showAuthFormError('');
    window.EasyReferralApp.setLoading(true, 'Sending password reset email...');

    try {
      await fb.auth.sendPasswordResetEmail(cleanEmail);
      window.EasyReferralApp.showToast(
        `Password reset link sent to ${cleanEmail}. Check your inbox or spam folder.`,
        'success',
        5000
      );
      AuthModuleState.activeTab = 'login';
      renderAuthScreen();
    } catch (error) {
      console.error('Password reset error:', error);
      showAuthFormError(mapFirebaseAuthError(error));
    } finally {
      window.EasyReferralApp.setLoading(false);
    }
  }

  async function resendVerificationEmail() {
    const user = window.EasyReferralApp.state.user;
    if (!user) return;

    window.EasyReferralApp.setLoading(true, 'Sending verification email...');
    try {
      await user.sendEmailVerification();
      startResendCountdown(60);
      window.EasyReferralApp.showToast(
        `Verification link sent to ${user.email}. Please check Inbox & Spam.`,
        'success',
        5000
      );
    } catch (error) {
      console.error('Resend verification error:', error);
      window.EasyReferralApp.showToast(mapFirebaseAuthError(error), 'danger');
    } finally {
      window.EasyReferralApp.setLoading(false);
    }
  }

  async function refreshEmailVerificationStatus() {
    const fb = window.EasyReferralFirebase;
    const user = window.EasyReferralApp.state.user;
    if (!fb || !user) return;

    window.EasyReferralApp.setLoading(true, 'Checking verification status...');
    try {
      await user.reload();
      const freshUser = fb.auth.currentUser;
      window.EasyReferralApp.state.user = freshUser;

      if (freshUser && freshUser.emailVerified) {
        await fb.db.collection('users').doc(freshUser.uid).update({
          emailVerified: true,
          updatedAt: fb.FieldValue.serverTimestamp()
        });
        window.EasyReferralApp.showToast('Email verified successfully!', 'success');
      } else {
        window.EasyReferralApp.showToast(
          'Email not verified yet. Open the link sent to your email first.',
          'warning'
        );
      }

      renderProfileRoute();
    } catch (error) {
      console.error('Reload user error:', error);
      window.EasyReferralApp.showToast('Could not refresh verification status.', 'danger');
    } finally {
      window.EasyReferralApp.setLoading(false);
    }
  }

  /**
   * Creates users/{uid} and wallets/{uid} on registration/first login.
   * Enforces role: 'user' and 0 initial balances.
   */
  async function ensureUserAndWalletDocuments(firebaseUser, extra = {}) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !firebaseUser) return null;

    const uid = firebaseUser.uid;
    const userRef = fb.db.collection('users').doc(uid);
    const walletRef = fb.db.collection('wallets').doc(uid);

    const userSnap = await userRef.get();
    const resolvedEmail = (firebaseUser.email || extra.email || '').toLowerCase();

    if (!userSnap.exists) {
      const resolvedName =
        (extra.fullName && extra.fullName.trim()) ||
        (firebaseUser.displayName && firebaseUser.displayName.trim()) ||
        resolvedEmail.split('@')[0] ||
        'EasyReferral User';

      const newUserDoc = {
        uid,
        publicUserId: generateUniqueUserId(uid),
        fullName: resolvedName,
        email: resolvedEmail,
        emailVerified: Boolean(firebaseUser.emailVerified),
        phoneNumber: extra.phoneNumber || '',
        role: 'user',
        status: 'active',
        createdAt: fb.FieldValue.serverTimestamp(),
        updatedAt: fb.FieldValue.serverTimestamp()
      };

      const batch = fb.db.batch();
      batch.set(userRef, newUserDoc);

      const walletSnap = await walletRef.get();
      if (!walletSnap.exists) {
        batch.set(walletRef, {
          userId: uid,
          availableDiamonds: 0,
          heldDiamonds: 0,
          earnedDiamonds: 0,
          spentDiamonds: 0,
          updatedAt: fb.FieldValue.serverTimestamp()
        });
      }

      await batch.commit();
      return newUserDoc;
    }

    const existingData = userSnap.data();
    const updates = {
      emailVerified: Boolean(firebaseUser.emailVerified),
      updatedAt: fb.FieldValue.serverTimestamp()
    };

    if (extra.fullName && extra.fullName.trim() && extra.fullName.trim() !== existingData.fullName) {
      updates.fullName = extra.fullName.trim();
    }
    if (extra.phoneNumber && extra.phoneNumber !== existingData.phoneNumber) {
      updates.phoneNumber = extra.phoneNumber;
    }

    await userRef.update(updates);

    const walletSnap = await walletRef.get();
    if (!walletSnap.exists) {
      await walletRef.set({
        userId: uid,
        availableDiamonds: 0,
        heldDiamonds: 0,
        earnedDiamonds: 0,
        spentDiamonds: 0,
        updatedAt: fb.FieldValue.serverTimestamp()
      });
    }

    return { ...existingData, ...updates };
  }

  async function updateUserProfile(newFullName, newPhoneInput) {
    const fb = window.EasyReferralFirebase;
    const user = window.EasyReferralApp.state.user;
    if (!fb || !user) {
      window.EasyReferralApp.showToast('Please sign in first.', 'warning');
      return;
    }

    const cleanName = (newFullName || '').trim();
    if (cleanName.length < 3 || cleanName.length > 60) {
      window.EasyReferralApp.showToast('Full name must be between 3 and 60 characters.', 'warning');
      return;
    }

    const normalizedPhone = normalizePakistaniPhone(newPhoneInput);
    if (!normalizedPhone) {
      window.EasyReferralApp.showToast('Enter a valid Pakistani mobile number (e.g., 03001234567).', 'warning');
      return;
    }

    window.EasyReferralApp.setLoading(true, 'Updating profile...');
    try {
      await fb.db.collection('users').doc(user.uid).update({
        fullName: cleanName,
        phoneNumber: normalizedPhone,
        updatedAt: fb.FieldValue.serverTimestamp()
      });

      await user.updateProfile({ displayName: cleanName });
      window.EasyReferralApp.showToast('Profile updated successfully.', 'success');
    } catch (error) {
      console.error('Profile update failed:', error);
      window.EasyReferralApp.showToast(error.message || 'Failed to update profile.', 'danger');
    } finally {
      window.EasyReferralApp.setLoading(false);
    }
  }

  async function signOutUser(silent = false) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.auth) return;

    if (!silent) {
      const confirmed = await window.EasyReferralApp.openConfirmModal({
        title: 'Sign Out',
        message: 'Are you sure you want to sign out of your EasyReferral account?',
        confirmText: 'Sign Out',
        danger: true
      });
      if (!confirmed) return;
    }

    try {
      detachRealtimeListeners();
      await fb.auth.signOut();
      if (!silent) {
        window.EasyReferralApp.showToast('You have been signed out.', 'info');
      }
      window.EasyReferralNav.navigateTo('profile');
    } catch (error) {
      console.error('Sign out error:', error);
      window.EasyReferralApp.showToast('Unable to sign out right now.', 'danger');
    }
  }

  function detachRealtimeListeners() {
    if (typeof AuthModuleState.profileUnsubscribe === 'function') {
      AuthModuleState.profileUnsubscribe();
      AuthModuleState.profileUnsubscribe = null;
    }
    if (typeof AuthModuleState.walletUnsubscribe === 'function') {
      AuthModuleState.walletUnsubscribe();
      AuthModuleState.walletUnsubscribe = null;
    }
  }

  function subscribeToUserAndWallet(uid) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !uid) return;

    detachRealtimeListeners();

    AuthModuleState.profileUnsubscribe = fb.db
      .collection('users')
      .doc(uid)
      .onSnapshot(
        (docSnap) => {
          if (!docSnap.exists) return;
          const profile = docSnap.data();

          if (profile.status === 'suspended') {
            window.EasyReferralApp.showToast(
              'Your account has been suspended. Contact support for assistance.',
              'danger',
              6000
            );
            signOutUser(true);
            return;
          }

          window.EasyReferralApp.state.profile = profile;
          window.EasyReferralApp.state.isAdmin = profile.role === 'admin';
          window.EasyReferralApp.syncShellHeaderAndSidebar();

          if (window.EasyReferralNav.getCurrentRoute() === 'profile') {
            renderAuthenticatedProfileView();
          }

          document.dispatchEvent(
            new CustomEvent('easyreferral:profile-updated', { detail: profile })
          );
        },
        (err) => {
          console.error('Profile listener error:', err);
        }
      );

    AuthModuleState.walletUnsubscribe = fb.db
      .collection('wallets')
      .doc(uid)
      .onSnapshot(
        (docSnap) => {
          if (!docSnap.exists) return;
          const wallet = docSnap.data();
          window.EasyReferralApp.state.wallet = {
            availableDiamonds: Number(wallet.availableDiamonds || 0),
            heldDiamonds: Number(wallet.heldDiamonds || 0),
            earnedDiamonds: Number(wallet.earnedDiamonds || 0),
            spentDiamonds: Number(wallet.spentDiamonds || 0)
          };
          window.EasyReferralApp.syncShellHeaderAndSidebar();

          document.dispatchEvent(
            new CustomEvent('easyreferral:wallet-updated', {
              detail: window.EasyReferralApp.state.wallet
            })
          );
        },
        (err) => {
          console.error('Wallet listener error:', err);
        }
      );
  }

  function bindPasswordToggleButtons(scopeEl) {
    if (!scopeEl) return;
    scopeEl.querySelectorAll('[data-toggle-password]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-toggle-password');
        const input = document.getElementById(targetId);
        if (!input) return;
        const isPassword = input.type === 'password';
        input.type = isPassword ? 'text' : 'password';
        btn.innerHTML = isPassword
          ? '<i class="fa-regular fa-eye-slash" aria-hidden="true"></i>'
          : '<i class="fa-regular fa-eye" aria-hidden="true"></i>';
      });
    });
  }

  function renderAuthScreen() {
    const container = document.getElementById('profile-content');
    if (!container) return;

    const fbConfigured = window.EasyReferralFirebase && window.EasyReferralFirebase.isConfigured;
    const tab = AuthModuleState.activeTab;

    let formHtml = '';
    if (tab === 'register') {
      formHtml = `
        <form id="form-email-register" class="auth-form" novalidate>
          <div id="auth-error-banner" class="form-error-banner is-hidden" role="alert"></div>

          <div class="form-group">
            <label class="form-label" for="reg-full-name">Full Name</label>
            <input type="text" id="reg-full-name" class="form-control" placeholder="e.g., Sharafat Ali" maxlength="60" required />
          </div>

          <div class="form-group">
            <label class="form-label" for="reg-email">Email Address</label>
            <input type="email" id="reg-email" class="form-control" placeholder="you@example.com" autocomplete="email" required />
            <span class="form-hint">A free verification link will be sent to this email.</span>
          </div>

          <div class="form-group">
            <label class="form-label" for="reg-phone">Pakistani Mobile Number</label>
            <div class="phone-input-group">
              <span class="phone-prefix">🇵🇰 +92</span>
              <input type="tel" id="reg-phone" class="phone-input-field" placeholder="3001234567" inputmode="numeric" maxlength="13" required />
            </div>
            <span class="form-hint">Used for JazzCash payouts and account identification.</span>
          </div>

          <div class="form-group">
            <label class="form-label" for="reg-password">Password</label>
            <div class="password-input-wrap">
              <input type="password" id="reg-password" class="form-control" placeholder="Minimum 6 characters" minlength="6" autocomplete="new-password" required />
              <button type="button" class="password-toggle-btn" data-toggle-password="reg-password" aria-label="Show password">
                <i class="fa-regular fa-eye" aria-hidden="true"></i>
              </button>
            </div>
          </div>

          <button type="submit" class="btn btn-primary btn-block">
            <i class="fa-solid fa-user-plus" aria-hidden="true"></i>
            <span>Create Free Account</span>
          </button>
        </form>
      `;
    } else if (tab === 'reset') {
      formHtml = `
        <form id="form-password-reset" class="auth-form" novalidate>
          <div id="auth-error-banner" class="form-error-banner is-hidden" role="alert"></div>

          <div class="form-group">
            <label class="form-label" for="reset-email">Registered Email Address</label>
            <input type="email" id="reset-email" class="form-control" placeholder="you@example.com" required />
            <span class="form-hint">We will email you a link to set a new password.</span>
          </div>

          <button type="submit" class="btn btn-primary btn-block">
            <i class="fa-solid fa-envelope" aria-hidden="true"></i>
            <span>Send Password Reset Link</span>
          </button>

          <div class="auth-actions-row">
            <button type="button" id="btn-back-to-login" class="link-btn">
              <i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Back to Sign In
            </button>
          </div>
        </form>
      `;
    } else {
      formHtml = `
        <form id="form-email-login" class="auth-form" novalidate>
          <div id="auth-error-banner" class="form-error-banner is-hidden" role="alert"></div>

          <div class="form-group">
            <label class="form-label" for="login-email">Email Address</label>
            <input type="email" id="login-email" class="form-control" placeholder="you@example.com" autocomplete="email" required />
          </div>

          <div class="form-group">
            <label class="form-label" for="login-password">Password</label>
            <div class="password-input-wrap">
              <input type="password" id="login-password" class="form-control" placeholder="Enter your password" autocomplete="current-password" required />
              <button type="button" class="password-toggle-btn" data-toggle-password="login-password" aria-label="Show password">
                <i class="fa-regular fa-eye" aria-hidden="true"></i>
              </button>
            </div>
          </div>

          <div class="auth-actions-row">
            <span></span>
            <button type="button" id="btn-forgot-password" class="link-btn">Forgot password?</button>
          </div>

          <button type="submit" class="btn btn-primary btn-block">
            <i class="fa-solid fa-right-to-bracket" aria-hidden="true"></i>
            <span>Sign In</span>
          </button>
        </form>
      `;
    }

    container.innerHTML = `
      <div class="auth-wrapper">
        <div class="auth-hero-card">
          <div class="auth-hero-badge">
            <i class="fa-solid fa-envelope-circle-check" aria-hidden="true"></i>
            <span>Free Email Verification &amp; Diamond Wallet</span>
          </div>
          <h2 class="auth-hero-title">Welcome to EasyReferral</h2>
          <p class="auth-hero-subtitle">
            Sign in or create your free account to post referral tasks, earn Diamonds (💎), and withdraw in PKR via JazzCash.
          </p>
        </div>

        ${
          !fbConfigured
            ? `<div class="form-error-banner">
                <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
                <span>Firebase configuration required: paste your Firebase Web Config into <strong>js/firebase-config.js</strong>.</span>
              </div>`
            : ''
        }

        <div class="card">
          ${
            tab !== 'reset'
              ? `<div class="auth-tabs" role="tablist">
                  <button type="button" class="auth-tab-btn ${tab === 'login' ? 'is-active' : ''}" data-auth-tab="login">
                    Sign In
                  </button>
                  <button type="button" class="auth-tab-btn ${tab === 'register' ? 'is-active' : ''}" data-auth-tab="register">
                    Create Account
                  </button>
                </div>`
              : ''
          }
          ${formHtml}
        </div>
      </div>
    `;

    bindPasswordToggleButtons(container);

    container.querySelectorAll('[data-auth-tab]').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        AuthModuleState.activeTab = tabBtn.getAttribute('data-auth-tab') || 'login';
        renderAuthScreen();
      });
    });

    document.getElementById('form-email-login')?.addEventListener('submit', (e) => {
      e.preventDefault();
      loginWithEmail({
        email: document.getElementById('login-email')?.value || '',
        password: document.getElementById('login-password')?.value || ''
      });
    });

    document.getElementById('form-email-register')?.addEventListener('submit', (e) => {
      e.preventDefault();
      registerWithEmail({
        fullName: document.getElementById('reg-full-name')?.value || '',
        email: document.getElementById('reg-email')?.value || '',
        phone: document.getElementById('reg-phone')?.value || '',
        password: document.getElementById('reg-password')?.value || ''
      });
    });

    document.getElementById('btn-forgot-password')?.addEventListener('click', () => {
      AuthModuleState.activeTab = 'reset';
      renderAuthScreen();
    });

    document.getElementById('btn-back-to-login')?.addEventListener('click', () => {
      AuthModuleState.activeTab = 'login';
      renderAuthScreen();
    });

    document.getElementById('form-password-reset')?.addEventListener('submit', (e) => {
      e.preventDefault();
      sendPasswordReset(document.getElementById('reset-email')?.value || '');
    });
  }

  function renderAuthenticatedProfileView() {
    const container = document.getElementById('profile-content');
    const state = window.EasyReferralApp.state;
    if (!container || !state.user) return;

    const profile = state.profile || {};
    const fullName = profile.fullName || state.user.displayName || 'EasyReferral User';
    const initials = window.EasyReferralApp.getInitials(fullName);
    const publicId = profile.publicUserId || state.user.uid.slice(0, 10).toUpperCase();
    const email = profile.email || state.user.email || '—';
    const isEmailVerified = Boolean(state.user.emailVerified);
    const phone = profile.phoneNumber || 'Not set';
    const roleLabel = profile.role === 'admin' ? 'Administrator' : 'Member';
    const statusLabel = (profile.status || 'active').toUpperCase();
    const memberSince = formatTimestamp(profile.createdAt);

    container.innerHTML = `
      <div class="profile-grid">
        ${
          !isEmailVerified
            ? `<div class="form-warning-banner" role="status">
                <div class="form-warning-header">
                  <i class="fa-solid fa-envelope-open-text" aria-hidden="true"></i>
                  <span>Please verify your email address (<strong>${escapeHtml(email)}</strong>). Click the link sent to your Inbox or Spam folder, then tap "I've Verified".</span>
                </div>
                <div class="form-warning-actions">
                  <button type="button" id="btn-check-verified" class="btn btn-primary btn-sm">
                    <i class="fa-solid fa-rotate" aria-hidden="true"></i>
                    <span>I've Verified</span>
                  </button>
                  <button type="button" id="btn-resend-verification" class="btn btn-ghost btn-sm">
                    Resend Verification Email
                  </button>
                </div>
              </div>`
            : ''
        }

        <div class="card profile-header-card">
          <div class="profile-identity">
            <div class="profile-avatar-lg">${escapeHtml(initials)}</div>
            <div>
              <h2 class="profile-name">${escapeHtml(fullName)}</h2>
              <p class="profile-sub">${escapeHtml(email)}</p>
              <div class="profile-badges">
                <span class="badge badge-success"><i class="fa-solid fa-circle-check"></i> ${escapeHtml(statusLabel)}</span>
                ${
                  isEmailVerified
                    ? '<span class="badge badge-success"><i class="fa-solid fa-shield-check"></i> Email Verified</span>'
                    : '<span class="badge badge-warning"><i class="fa-solid fa-clock"></i> Email Unverified</span>'
                }
                <span class="badge badge-primary">${escapeHtml(roleLabel)}</span>
              </div>
            </div>
          </div>

          <button type="button" id="btn-profile-logout" class="btn btn-danger btn-sm">
            <i class="fa-solid fa-right-from-bracket" aria-hidden="true"></i>
            <span>Logout</span>
          </button>
        </div>

        <div class="card">
          <h3 class="card-title">Account Details</h3>
          <p class="card-muted" style="margin-bottom: 14px;">Your unique marketplace identifiers and wallet summary.</p>

          <div class="profile-meta-list">
            <div class="profile-meta-item">
              <div class="profile-meta-label">Unique User ID</div>
              <div class="profile-meta-value">
                <span id="profile-public-id">${escapeHtml(publicId)}</span>
                <button type="button" class="copy-inline-btn" id="btn-copy-user-id">
                  <i class="fa-regular fa-copy"></i> Copy
                </button>
              </div>
            </div>

            <div class="profile-meta-item">
              <div class="profile-meta-label">Pakistani Mobile Number</div>
              <div class="profile-meta-value">${escapeHtml(phone)}</div>
            </div>

            <div class="profile-meta-item">
              <div class="profile-meta-label">Member Since</div>
              <div class="profile-meta-value">${escapeHtml(memberSince)}</div>
            </div>

            <div class="profile-meta-item">
              <div class="profile-meta-label">Available Wallet</div>
              <div class="profile-meta-value">${window.EasyReferralApp.formatDiamonds(state.wallet.availableDiamonds)}</div>
            </div>
          </div>
        </div>

        <div class="card">
          <h3 class="card-title">Edit Profile</h3>
          <p class="card-muted" style="margin-bottom: 14px;">Update your display name or Pakistani mobile number.</p>

          <form id="form-edit-profile" class="auth-form">
            <div class="form-group">
              <label class="form-label" for="edit-full-name">Full Name</label>
              <input
                type="text"
                id="edit-full-name"
                class="form-control"
                value="${escapeHtml(fullName)}"
                minlength="3"
                maxlength="60"
                required
              />
            </div>

            <div class="form-group">
              <label class="form-label" for="edit-phone-number">Pakistani Mobile Number</label>
              <div class="phone-input-group">
                <span class="phone-prefix">🇵🇰 +92</span>
                <input
                  type="tel"
                  id="edit-phone-number"
                  class="phone-input-field"
                  value="${escapeHtml(phone.replace(/^\+92/, ''))}"
                  placeholder="3001234567"
                  inputmode="numeric"
                  maxlength="13"
                  required
                />
              </div>
            </div>

            <div class="auth-actions-row">
              <button type="submit" class="btn btn-primary">
                <i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>
                <span>Save Changes</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    `;

    updateResendButtonUI();

    document.getElementById('btn-check-verified')?.addEventListener('click', refreshEmailVerificationStatus);
    document.getElementById('btn-resend-verification')?.addEventListener('click', resendVerificationEmail);
    document.getElementById('btn-profile-logout')?.addEventListener('click', () => signOutUser(false));

    document.getElementById('btn-copy-user-id')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(publicId);
        window.EasyReferralApp.showToast('User ID copied to clipboard.', 'success');
      } catch (_) {
        window.EasyReferralApp.showToast(`User ID: ${publicId}`, 'info');
      }
    });

    document.getElementById('form-edit-profile')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const updatedName = document.getElementById('edit-full-name')?.value || '';
      const updatedPhone = document.getElementById('edit-phone-number')?.value || '';
      updateUserProfile(updatedName, updatedPhone);
    });
  }

  function renderProfileRoute() {
    if (window.EasyReferralApp.state.user) {
      renderAuthenticatedProfileView();
    } else {
      renderAuthScreen();
    }
  }

  function initAuthListener() {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.auth) {
      renderAuthScreen();
      return;
    }

    fb.auth.onAuthStateChanged(async (firebaseUser) => {
      window.EasyReferralApp.state.user = firebaseUser || null;

      if (firebaseUser) {
        try {
          await ensureUserAndWalletDocuments(firebaseUser);
          subscribeToUserAndWallet(firebaseUser.uid);
        } catch (err) {
          console.error('Error initializing user documents:', err);
        }
      } else {
        detachRealtimeListeners();
        window.EasyReferralApp.state.profile = null;
        window.EasyReferralApp.state.isAdmin = false;
        window.EasyReferralApp.state.wallet = {
          availableDiamonds: 0,
          heldDiamonds: 0,
          earnedDiamonds: 0,
          spentDiamonds: 0
        };
      }

      window.EasyReferralApp.syncShellHeaderAndSidebar();
      renderProfileRoute();

      document.dispatchEvent(
        new CustomEvent('easyreferral:auth-changed', { detail: { user: firebaseUser } })
      );
    });

    window.EasyReferralNav.onRouteChange((route) => {
      if (route === 'profile') {
        renderProfileRoute();
      }
    });
  }

  window.EasyReferralAuth = {
    isValidEmail,
    normalizePakistaniPhone,
    registerWithEmail,
    loginWithEmail,
    sendPasswordReset,
    resendVerificationEmail,
    refreshEmailVerificationStatus,
    updateUserProfile,
    signOutUser,
    renderProfileRoute,
    initAuthListener
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAuthListener);
  } else {
    initAuthListener();
  }
})();

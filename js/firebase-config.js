(function () {
  'use strict';

  /**
   * REQUIRED: Replace the placeholder values below with your actual
   * Firebase Web App configuration from Firebase Console:
   * Project Settings -> General -> Your apps -> Web app -> SDK setup and configuration
   */
  const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyBuGIOBBbymnvGjONXEVlF6IR_urPxnLog',
    authDomain: 'easyreferral-b8f14.firebaseapp.com',
    projectId: 'easyreferral-b8f14',
    storageBucket: 'easyreferral-b8f14.firebasestorage.app',
    messagingSenderId: '1072648638138',
    appId: '1:1072648638138:web:7bdb800d0f5c68920bfc83',
    measurementId: 'G-8W3DT0MDYT'
  };

  function isFirebaseConfigured() {
    return (
      FIREBASE_CONFIG.apiKey &&
      !FIREBASE_CONFIG.apiKey.startsWith('YOUR_') &&
      FIREBASE_CONFIG.projectId &&
      !FIREBASE_CONFIG.projectId.startsWith('YOUR_')
    );
  }

  function initFirebaseServices() {
    if (typeof window.firebase === 'undefined') {
      console.error('Firebase SDK scripts failed to load.');
      return null;
    }

    if (!window.firebase.apps.length) {
      window.firebase.initializeApp(FIREBASE_CONFIG);
    }

    const app = window.firebase.app();
    const auth = window.firebase.auth();
    const db = window.firebase.firestore();
    const storage = window.firebase.storage();
    const functions = window.firebase.functions();

    // Persist session locally on mobile/Android WebView
    auth.setPersistence(window.firebase.auth.Auth.Persistence.LOCAL).catch((err) => {
      console.warn('Auth persistence warning:', err);
    });

    const services = {
      app,
      auth,
      db,
      storage,
      functions,
      FieldValue: window.firebase.firestore.FieldValue,
      Timestamp: window.firebase.firestore.Timestamp,
      isConfigured: isFirebaseConfigured()
    };

    window.EasyReferralFirebase = services;
    return services;
  }

  initFirebaseServices();
})();

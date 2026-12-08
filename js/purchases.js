(function () {
  'use strict';

  const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024; // 5 MB
  const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

  const PurchaseState = {
    paymentSettings: {
      paymentInstructions:
        'Send the payment to the official wallet details shared by support or admin, save the Transaction ID (TID) or TxID, and upload a clear payment receipt screenshot. Diamonds are credited only after manual verification.',
      buyRatePkrPerDiamond: 1,
      minDiamonds: 100,
      maxDiamonds: 1000000
    },
    selectedFile: null,
    previewUrl: '',
    userPurchases: [],
    purchasesUnsub: null,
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

  function getStatusBadgeClass(status) {
    switch (status) {
      case 'Approved':
        return 'badge-success';
      case 'Rejected':
        return 'badge-danger';
      case 'Pending':
      default:
        return 'badge-warning';
    }
  }

  function subscribeToPaymentSettings() {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db) return;

    if (typeof PurchaseState.settingsUnsub === 'function') {
      PurchaseState.settingsUnsub();
    }

    const applySettingsDoc = (docSnap) => {
      if (!docSnap || !docSnap.exists) return;
      const data = docSnap.data() || {};
      PurchaseState.paymentSettings = {
        paymentInstructions:
          data.paymentInstructions ||
          data.instructions ||
          PurchaseState.paymentSettings.paymentInstructions,
        buyRatePkrPerDiamond: Number(
          data.buyRatePkrPerDiamond ||
            data.pkrPerDiamond ||
            PurchaseState.paymentSettings.buyRatePkrPerDiamond
        ),
        minDiamonds: Number(
          data.minDiamonds ||
            data.minPurchase ||
            PurchaseState.paymentSettings.minDiamonds
        ),
        maxDiamonds: Number(
          data.maxDiamonds ||
            data.maxPurchase ||
            PurchaseState.paymentSettings.maxDiamonds
        )
      };
      if (window.EasyReferralNav?.getCurrentRoute() === 'buy-diamonds') {
        renderBuyDiamondsView();
      }
    };

    const unsubBuyDiamonds = fb.db
      .collection('app_settings')
      .doc('buy_diamonds')
      .onSnapshot(applySettingsDoc, () => {});

    const unsubLegacyPayment = fb.db
      .collection('app_settings')
      .doc('payment')
      .onSnapshot((docSnap) => {
        if (!docSnap.exists) return;
        fb.db
          .collection('app_settings')
          .doc('buy_diamonds')
          .get()
          .then((buySnap) => {
            if (!buySnap.exists) applySettingsDoc(docSnap);
          })
          .catch(() => applySettingsDoc(docSnap));
      }, () => {});

    PurchaseState.settingsUnsub = () => {
      unsubBuyDiamonds();
      unsubLegacyPayment();
    };
  }

  function subscribeToUserPurchases(uid) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !uid) return;

    if (typeof PurchaseState.purchasesUnsub === 'function') {
      PurchaseState.purchasesUnsub();
    }

    PurchaseState.purchasesUnsub = fb.db
      .collection('diamond_purchases')
      .where('userId', '==', uid)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .onSnapshot(
        (snap) => {
          PurchaseState.userPurchases = snap.docs.map((doc) => ({
            id: doc.id,
            ...doc.data()
          }));
          if (window.EasyReferralNav.getCurrentRoute() === 'buy-diamonds') {
            renderBuyDiamondsView();
          }
        },
        (err) => console.error('User purchases listener error:', err)
      );
  }

  function detachPurchaseListeners() {
    if (typeof PurchaseState.purchasesUnsub === 'function') {
      PurchaseState.purchasesUnsub();
      PurchaseState.purchasesUnsub = null;
    }
    PurchaseState.userPurchases = [];
  }

  function validateScreenshotFile(file) {
    if (!file) {
      return 'Please upload a payment screenshot image (JPG, PNG, or WEBP).';
    }
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      return 'Unsupported file format. Upload a JPG, PNG, or WEBP image.';
    }
    if (file.size > MAX_SCREENSHOT_BYTES) {
      return 'Screenshot size must be 5 MB or less.';
    }
    return null;
  }

  function handleFileSelection(file) {
  const errMsg = validateScreenshotFile(file);
  if (errMsg) {
    PurchaseState.selectedFile = null;
    PurchaseState.previewUrl = '';
    window.EasyReferralApp.showToast(errMsg, 'warning');
    renderBuyDiamondsView();
    return;
  }

  if (PurchaseState.previewUrl && PurchaseState.previewUrl.startsWith('blob:')) {
    URL.revokeObjectURL(PurchaseState.previewUrl);
  }

  PurchaseState.selectedFile = file;
  PurchaseState.previewUrl = URL.createObjectURL(file);
  PurchaseState.compressedScreenshot = ''; // Pehle wala clear karo
  renderBuyDiamondsView();

  // FIX: Image ko yahin pe chhota karo, taake Submit pe bara na jaye
  compressImage(file).then((compressed) => {
    PurchaseState.compressedScreenshot = compressed;
    console.log('Compressed Size:', Math.round(compressed.length / 1024) + ' KB');
  }).catch((e) => {
    console.warn('Compress fail, original use hoga', e);
  });
}

// YE NAYA FUNCTION ISKE NEECHE PASTE KAR DO
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxW = 600;
        let w = img.width, h = img.height;
        if (w > maxW) { h = Math.round((h * maxW) / w); w = maxW; }
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.5)); // 0.5 = Size 3 guna chhota
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

  function getFileExtension(file) {
    const typeMap = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp'
    };
    if (typeMap[file.type]) return typeMap[file.type];
    const parts = (file.name || '').split('.');
    return parts.length > 1 ? parts.pop().toLowerCase() : 'jpg';
  }

  // FIXED - Pehle sirf APNE purchases lao, phir TID andar check karo
async function isDuplicateTransactionId(transactionId) {
  const fb = window.EasyReferralFirebase;
  const cleanTid = (transactionId || '').trim();
  const uid = fb.auth?.currentUser?.uid || window.EasyReferralApp?.state?.user?.uid;
  if (!uid || !cleanTid) return false;

  const snap = await fb.db
    .collection('diamond_purchases')
    .where('userId', '==', uid) // <-- FIX: Ab sirf apna data maang raha hai
    .limit(50)
    .get();

  return snap.docs.some((doc) => {
    const data = doc.data() || {};
    return (data.transactionId || '').trim() === cleanTid;
  });
}

    

  async function submitPurchaseRequest({ diamondsInput, transactionIdInput }) {
    if (PurchaseState.isSubmitting) return;

    const fb = window.EasyReferralFirebase;
    const state = window.EasyReferralApp.state;

    if (!fb || !fb.isConfigured) {
      window.EasyReferralApp.showToast('Configure Firebase in js/firebase-config.js first.', 'warning');
      return;
    }
    if (!state.user) {
      window.EasyReferralApp.showToast('Please sign in before buying Diamonds.', 'warning');
      window.EasyReferralNav.navigateTo('profile');
      return;
    }

    const qty = Number(diamondsInput);
    const settings = PurchaseState.paymentSettings;
    const cleanTid = (transactionIdInput || '').trim();
    const file = PurchaseState.selectedFile;

    if (!Number.isInteger(qty) || qty < settings.minDiamonds || qty > settings.maxDiamonds) {
      window.EasyReferralApp.showToast(
        `Enter a whole Diamond quantity between ${settings.minDiamonds.toLocaleString('en-PK')} and ${settings.maxDiamonds.toLocaleString('en-PK')}.`,
        'warning'
      );
      return;
    }

    if (!cleanTid || cleanTid.length < 5 || cleanTid.length > 80) {
      window.EasyReferralApp.showToast('Enter a valid Wallet Transaction ID (TID / TxID).', 'warning');
      return;
    }

    const fileErr = validateScreenshotFile(file);
    if (fileErr) {
      window.EasyReferralApp.showToast(fileErr, 'warning');
      return;
    }

    PurchaseState.isSubmitting = true;
    window.EasyReferralApp.setLoading(true, 'Uploading payment proof...');

    try {
      const duplicate = await isDuplicateTransactionId(cleanTid);
      if (duplicate) {
        window.EasyReferralApp.showToast(
          'This Wallet Transaction ID has already been submitted.',
          'danger'
        );
        return;
      }

      const purchaseDocRef = fb.db.collection('diamond_purchases').doc();
      const requestId = purchaseDocRef.id;
      const ext = getFileExtension(file);
      const storagePath = `payment_screenshots/${state.user.uid}/${requestId}_${Date.now()}.${ext}`;

      const screenshotUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            const maxW = 600;
            const scale = Math.min(1, maxW / img.width);
            canvas.width = img.width * scale;
            canvas.height = img.height * scale;
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/jpeg', 0.5));
          };
          img.onerror = reject;
          img.src = reader.result;
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const amountPkr = Math.round(qty * settings.buyRatePkrPerDiamond);
      const profile = state.profile || {};

      await purchaseDocRef.set({
        requestId,
        userId: state.user.uid,
        userName: profile.fullName || state.user.displayName || 'Member',
        userPhone: profile.phoneNumber || '',
        diamondsQuantity: qty,
        ratePkrPerDiamond: settings.buyRatePkrPerDiamond,
        amountPkr,
        paymentMethod: 'Wallet',
        transactionId: cleanTid,
        screenshotUrl,
        screenshotPath: storagePath,
        status: 'Pending',
        rejectionReason: null,
        reviewedBy: null,
        reviewedAt: null,
        createdAt: fb.FieldValue.serverTimestamp(),
        updatedAt: fb.FieldValue.serverTimestamp()
      });

      if (PurchaseState.previewUrl && PurchaseState.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(PurchaseState.previewUrl);
      }
      PurchaseState.selectedFile = null;
      PurchaseState.previewUrl = '';

      window.EasyReferralApp.showToast(
        `Purchase request for ${qty.toLocaleString('en-PK')} 💎 submitted! Awaiting admin verification.`,
        'success',
        4500
      );
      renderBuyDiamondsView();
    } catch (error) {
      console.error('Purchase request error:', error);
      window.EasyReferralApp.showToast(
        error.message || 'Failed to submit purchase request.',
        'danger'
      );
    } finally {
      PurchaseState.isSubmitting = false;
      window.EasyReferralApp.setLoading(false);
    }
  }

  async function approveDiamondPurchase(requestId, adminUid) {
    const fb = window.EasyReferralFirebase;
    if (!fb || !fb.db || !requestId) {
      throw new Error('Invalid purchase approval parameters.');
    }

    const purchaseRef = fb.db.collection('diamond_purchases').doc(requestId);
    const txRef = fb.db.collection('wallet_transactions').doc();
    const notifRef = fb.db.collection('notifications').doc();

    const result = await fb.db.runTransaction(async (transaction) => {
      const purchaseSnap = await transaction.get(purchaseRef);
      if (!purchaseSnap.exists) {
        throw new Error('Purchase request not found.');
      }

      const purchase = purchaseSnap.data();
      if (purchase.status !== 'Pending') {
        throw new Error(`Purchase is already ${purchase.status} and cannot be approved again.`);
      }

      const targetUserId = purchase.userId;
      const diamonds = Number(purchase.diamondsQuantity || 0);
      if (!Number.isInteger(diamonds) || diamonds <= 0) {
        throw new Error('Invalid Diamond quantity on purchase request.');
      }

      const walletRef = fb.db.collection('wallets').doc(targetUserId);
      const walletSnap = await transaction.get(walletRef);

      const currentAvailable = walletSnap.exists
        ? Number(walletSnap.data().availableDiamonds || 0)
        : 0;
      const currentHeld = walletSnap.exists ? Number(walletSnap.data().heldDiamonds || 0) : 0;
      const currentEarned = walletSnap.exists
        ? Number(walletSnap.data().earnedDiamonds || 0)
        : 0;
      const currentSpent = walletSnap.exists ? Number(walletSnap.data().spentDiamonds || 0) : 0;

      const nextAvailable = currentAvailable + diamonds;

      transaction.set(
        walletRef,
        {
          userId: targetUserId,
          availableDiamonds: nextAvailable,
          heldDiamonds: currentHeld,
          earnedDiamonds: currentEarned,
          spentDiamonds: currentSpent,
          updatedAt: fb.FieldValue.serverTimestamp()
        },
        { merge: true }
      );

      transaction.set(txRef, {
        transactionId: txRef.id,
        userId: targetUserId,
        type: 'Diamond Purchase',
        direction: 'credit',
        amount: diamonds,
        amountPkr: Number(purchase.amountPkr || 0),
        balanceBefore: currentAvailable,
        balanceAfter: nextAvailable,
        referenceId: requestId,
        paymentTransactionId: purchase.transactionId || '',
        status: 'completed',
        note: `Wallet purchase approved (${diamonds.toLocaleString('en-PK')} 💎, TID: ${purchase.transactionId || 'N/A'})`,
        createdAt: fb.FieldValue.serverTimestamp()
      });

      transaction.update(purchaseRef, {
        status: 'Approved',
        rejectionReason: null,
        reviewedBy: adminUid || 'admin',
        reviewedAt: fb.FieldValue.serverTimestamp(),
        updatedAt: fb.FieldValue.serverTimestamp()
      });

      transaction.set(notifRef, {
        userId: targetUserId,
        title: 'Purchase Request Approved',
        message: `Your purchase of ${diamonds.toLocaleString('en-PK')} Diamonds (💎) has been approved and added to your wallet.`,
        type: 'purchase_approved',
        referenceId: requestId,
        read: false,
        createdAt: fb.FieldValue.serverTimestamp()
      });

      return { userId: targetUserId, diamonds };
    });

    return result;
  }

  async function rejectDiamondPurchase(requestId, rejectionReason, adminUid) {
    const fb = window.EasyReferralFirebase;
    const cleanReason = (rejectionReason || '').trim();
    if (!fb || !fb.db || !requestId) {
      throw new Error('Invalid purchase rejection parameters.');
    }
    if (!cleanReason || cleanReason.length < 3) {
      throw new Error('A clear rejection reason is required.');
    }

    const purchaseRef = fb.db.collection('diamond_purchases').doc(requestId);
    const notifRef = fb.db.collection('notifications').doc();

    const result = await fb.db.runTransaction(async (transaction) => {
      const purchaseSnap = await transaction.get(purchaseRef);
      if (!purchaseSnap.exists) {
        throw new Error('Purchase request not found.');
      }

      const purchase = purchaseSnap.data();
      if (purchase.status !== 'Pending') {
        throw new Error(`Purchase is already ${purchase.status} and cannot be rejected.`);
      }

      transaction.update(purchaseRef, {
        status: 'Rejected',
        rejectionReason: cleanReason,
        reviewedBy: adminUid || 'admin',
        reviewedAt: fb.FieldValue.serverTimestamp(),
        updatedAt: fb.FieldValue.serverTimestamp()
      });

      transaction.set(notifRef, {
        userId: purchase.userId,
        title: 'Purchase Request Rejected',
        message: `Your purchase request for ${Number(purchase.diamondsQuantity || 0).toLocaleString('en-PK')} Diamonds was rejected: ${cleanReason}`,
        type: 'purchase_rejected',
        referenceId: requestId,
        read: false,
        createdAt: fb.FieldValue.serverTimestamp()
      });

      return { userId: purchase.userId, reason: cleanReason };
    });

    return result;
  }

  function openScreenshotModal(url, titleText) {
    if (!url) return;
    window.EasyReferralApp.openDetailModal({
      title: titleText || 'Payment Screenshot',
      html: `
        <div style="text-align:center;">
          <img
            src="${escapeHtml(url)}"
            alt="${escapeHtml(titleText || 'Wallet Payment Receipt')}"
            style="max-width:100%;max-height:65dvh;border-radius:12px;border:1px solid var(--color-border);"
          />
        </div>
      `
    });
  }

  function renderBuyDiamondsView() {
    const container = document.getElementById('buy-diamonds-content');
    if (!container) return;

    const state = window.EasyReferralApp.state;
    if (!state.user) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i class="fa-solid fa-lock" aria-hidden="true"></i></div>
          <h2 class="empty-state-title">Sign In to Buy Diamonds</h2>
          <p class="empty-state-text">Sign in with your account to purchase Diamonds via Wallet and track your verification requests.</p>
          <button type="button" class="btn btn-primary" data-navigate="profile">
            Sign In / Register
          </button>
        </div>
      `;
      return;
    }

    const settings = PurchaseState.paymentSettings;
    const defaultQty = 2000;
    const initialPkr = Math.round(defaultQty * settings.buyRatePkrPerDiamond);

    container.innerHTML = `
      <div class="purchase-layout">
        <!-- Left Column: Wallet Payment Instructions + Purchase Form -->
        <div class="wallet-stack">
          <div class="jazzcash-card">
            <div class="jazzcash-header">
              <div class="jazzcash-brand">
                <i class="fa-solid fa-wallet" aria-hidden="true"></i>
                <span>Wallet Manual Payment</span>
              </div>
              <span class="badge badge-warning">Manual Review</span>
            </div>

            <p class="jazzcash-instructions">${escapeHtml(settings.paymentInstructions)}</p>
          </div>

          <div class="card">
            <h2 class="card-title">Submit Diamond Purchase Request</h2>
            <p class="card-muted" style="margin-bottom: 14px;">
              Rate: <strong>1 💎 = Rs. ${settings.buyRatePkrPerDiamond}</strong> • Current Balance: <strong>${window.EasyReferralApp.formatDiamonds(state.wallet.availableDiamonds)}</strong>
            </p>

            <form id="form-buy-diamonds" class="auth-form" novalidate>
              <div class="form-group">
                <label class="form-label" for="purchase-diamonds-qty">Number of Diamonds (💎)</label>
                <input
                  type="number"
                  id="purchase-diamonds-qty"
                  class="form-control"
                  value="${defaultQty}"
                  min="${settings.minDiamonds}"
                  max="${settings.maxDiamonds}"
                  step="1"
                  required
                />
              </div>

              <div class="payment-summary-box">
                <div class="payment-summary-row">
                  <span>Diamonds Quantity</span>
                  <strong id="summary-diamonds-qty">${defaultQty.toLocaleString('en-PK')} 💎</strong>
                </div>
                <div class="payment-summary-row">
                  <span>Price per Diamond</span>
                  <span>Rs. ${settings.buyRatePkrPerDiamond}</span>
                </div>
                <div class="payment-summary-row payment-summary-total">
                  <span>Total Payment Amount</span>
                  <span id="summary-payment-pkr">${window.EasyReferralApp.formatPKR(initialPkr)}</span>
                </div>
              </div>

              <div class="form-group">
                <label class="form-label" for="purchase-transaction-id">Wallet Transaction ID (TID / TxID)</label>
                <input
                  type="text"
                  id="purchase-transaction-id"
                  class="form-control"
                  placeholder="e.g., 12345678901 or wallet transaction hash"
                  maxlength="80"
                  required
                />
              </div>

              <div class="form-group">
                <label class="form-label">Payment Screenshot (JPG, PNG, WEBP — Max 5 MB)</label>
                <label for="purchase-screenshot-file" class="upload-dropzone">
                  <i class="fa-solid fa-cloud-arrow-up" style="font-size:1.35rem;color:var(--color-primary);" aria-hidden="true"></i>
                  <span style="font-size:0.875rem;font-weight:600;">
                    ${
                      PurchaseState.selectedFile
                        ? escapeHtml(PurchaseState.selectedFile.name)
                        : 'Tap to choose Wallet payment screenshot'
                    }
                  </span>
                  <span class="form-hint">Diamonds are not credited automatically on upload</span>
                </label>
                <input
                  type="file"
                  id="purchase-screenshot-file"
                  class="is-hidden"
                  accept="image/jpeg,image/png,image/webp"
                />
                ${
                  PurchaseState.previewUrl
                    ? `<img src="${escapeHtml(PurchaseState.previewUrl)}" alt="Selected payment receipt preview" class="screenshot-preview-img" />`
                    : ''
                }
              </div>

              <button type="submit" class="btn btn-primary btn-block">
                <i class="fa-solid fa-paper-plane" aria-hidden="true"></i>
                <span>Submit Purchase Request</span>
              </button>
            </form>
          </div>
        </div>

        <!-- Right Column: User Purchase Requests Status -->
        <div class="card">
          <div class="section-header-row">
            <h2 class="section-heading">My Purchase Requests</h2>
            <span class="badge badge-primary">${PurchaseState.userPurchases.length}</span>
          </div>

          ${
            PurchaseState.userPurchases.length === 0
              ? `<div class="empty-state">
                  <div class="empty-state-icon"><i class="fa-regular fa-gem" aria-hidden="true"></i></div>
                  <h3 class="empty-state-title">No Purchase Requests Yet</h3>
                  <p class="empty-state-text">Your submitted Wallet Diamond purchase requests and admin verification statuses will appear here.</p>
                </div>`
              : `<div class="purchase-history-list">
                  ${PurchaseState.userPurchases
                    .map((item) => {
                      const badgeCls = getStatusBadgeClass(item.status);
                      return `
                        <div class="purchase-item-card">
                          <div class="purchase-item-top">
                            <span class="purchase-item-amount">
                              ${Number(item.diamondsQuantity || 0).toLocaleString('en-PK')} 💎 — ${window.EasyReferralApp.formatPKR(item.amountPkr || 0)}
                            </span>
                            <span class="badge ${badgeCls}">${escapeHtml(item.status || 'Pending')}</span>
                          </div>
                          <div class="purchase-item-meta">
                            <span><strong>TID:</strong> ${escapeHtml(item.transactionId || '—')}</span>
                            <span><strong>Date:</strong> ${escapeHtml(formatDateTime(item.createdAt))}</span>
                          </div>
                          ${
                            item.status === 'Rejected' && item.rejectionReason
                              ? `<div class="purchase-rejection-box">
                                  <i class="fa-solid fa-circle-xmark" aria-hidden="true"></i>
                                  Reason: ${escapeHtml(item.rejectionReason)}
                                </div>`
                              : ''
                          }
                          ${
                            item.screenshotUrl
                              ? `<div class="purchase-item-actions">
                                  <button
                                    type="button"
                                    class="btn btn-ghost btn-sm"
                                    data-view-screenshot="${escapeHtml(item.screenshotUrl)}"
                                    data-screenshot-title="TID ${escapeHtml(item.transactionId || item.id)}"
                                  >
                                    <i class="fa-regular fa-image" aria-hidden="true"></i>
                                    <span>View Receipt</span>
                                  </button>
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

    const qtyInput = document.getElementById('purchase-diamonds-qty');
    const summaryQty = document.getElementById('summary-diamonds-qty');
    const summaryPkr = document.getElementById('summary-payment-pkr');

    qtyInput?.addEventListener('input', () => {
      const val = Math.max(0, Math.floor(Number(qtyInput.value || 0)));
      const pkr = Math.round(val * settings.buyRatePkrPerDiamond);
      if (summaryQty) summaryQty.textContent = `${val.toLocaleString('en-PK')} 💎`;
      if (summaryPkr) summaryPkr.textContent = window.EasyReferralApp.formatPKR(pkr);
    });

    document.getElementById('purchase-screenshot-file')?.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleFileSelection(file);
    });

    document.getElementById('form-buy-diamonds')?.addEventListener('submit', (e) => {
      e.preventDefault();
      submitPurchaseRequest({
        diamondsInput: document.getElementById('purchase-diamonds-qty')?.value,
        transactionIdInput: document.getElementById('purchase-transaction-id')?.value
      });
    });

    container.querySelectorAll('[data-view-screenshot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openScreenshotModal(
          btn.getAttribute('data-view-screenshot'),
          btn.getAttribute('data-screenshot-title')
        );
      });
    });
  }

  function initPurchasesModule() {
    subscribeToPaymentSettings();

    document.addEventListener('easyreferral:auth-changed', (event) => {
      const user = event.detail && event.detail.user;
      if (user) {
        subscribeToUserPurchases(user.uid);
      } else {
        detachPurchaseListeners();
      }
      if (window.EasyReferralNav.getCurrentRoute() === 'buy-diamonds') {
        renderBuyDiamondsView();
      }
    });

    window.EasyReferralNav.onRouteChange((route) => {
      if (route === 'buy-diamonds') {
        renderBuyDiamondsView();
      }
    });

    if (window.EasyReferralNav.getCurrentRoute() === 'buy-diamonds') {
      renderBuyDiamondsView();
    }
  }

  window.EasyReferralPurchases = {
    getPaymentSettings: () => ({ ...PurchaseState.paymentSettings }),
    submitPurchaseRequest,
    approveDiamondPurchase,
    rejectDiamondPurchase,
    renderBuyDiamondsView,
    initPurchasesModule
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPurchasesModule);
  } else {
    initPurchasesModule();
  }
})();

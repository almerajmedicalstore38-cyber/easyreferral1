// server.js - ONE FILE - Netlify + Koyeb + Cloudflare
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import admin from 'firebase-admin';

const app = new Hono();
app.use('*', cors({ origin: '*', allowMethods: ['GET','POST','OPTIONS'] }));

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  });
}
const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;

app.get('/health', (c) => c.json({ status: 'ok', server: process.env.SERVER_NAME || 'unknown' }));

async function checkKey(key) {
  if (!key) return null;
  const doc = await db.collection('idempotency').doc(key).get();
  return doc.exists ? doc.data().result : null;
}
async function saveKey(key, result) {
  if (!key) return;
  await db.collection('idempotency').doc(key).set({ result, createdAt: FieldValue.serverTimestamp() });
}

// 1. CREATE TASK
app.post('/api/create-task', async (c) => {
  try {
    const { posterId, title, reward, workersNeeded, idempotencyKey } = await c.req.json();
    const old = await checkKey(idempotencyKey);
    if (old) return c.json(old);
    const totalHeld = reward * workersNeeded;
    const result = await db.runTransaction(async (t) => {
      const walletRef = db.collection('wallets').doc(posterId);
      const wallet = await t.get(walletRef);
      if (!wallet.exists) throw new Error('Wallet nahi mila');
      const available = wallet.data().available || 0;
      if (available < totalHeld) throw new Error('Balance kam hai');
      const lockRef = db.collection('locks').doc(posterId);
      const lock = await t.get(lockRef);
      if (lock.exists && lock.data().locked === true) throw new Error('Pehle wala task khatam karo');
      t.update(walletRef, { available: available - totalHeld });
      t.set(lockRef, { locked: true, taskId: 'pending', updatedAt: FieldValue.serverTimestamp() });
      const taskRef = db.collection('tasks').doc();
      t.set(taskRef, { posterId, title, reward, workersNeeded, totalHeld, remainingHeld: totalHeld, status: 'active', createdAt: FieldValue.serverTimestamp() });
      t.update(lockRef, { taskId: taskRef.id });
      return { success: true, taskId: taskRef.id, totalHeld };
    });
    await saveKey(idempotencyKey, result);
    return c.json(result);
  } catch (e) { return c.json({ success: false, error: e.message }, 400); }
});

// 2. POSTER REVIEW
app.post('/api/poster-review', async (c) => {
  try {
    const { posterId, submissionId, decision, idempotencyKey } = await c.req.json();
    const old = await checkKey(idempotencyKey);
    if (old) return c.json(old);
    const subRef = db.collection('submissions').doc(submissionId);
    const sub = await subRef.get();
    if (!sub.exists) throw new Error('Submission nahi mili');
    const task = await db.collection('tasks').doc(sub.data().taskId).get();
    if (task.data().posterId !== posterId) throw new Error('Ye tumhara task nahi hai');
    await subRef.update({ posterDecision: decision, posterDecisionAt: FieldValue.serverTimestamp(), status: decision === 'approve' ? 'waiting_admin' : 'rejected_by_poster' });
    const result = { success: true, submissionId, decision };
    await saveKey(idempotencyKey, result);
    return c.json(result);
  } catch (e) { return c.json({ success: false, error: e.message }, 400); }
});

// 3. ADMIN FINAL
app.post('/api/admin-final', async (c) => {
  try {
    const { submissionId, idempotencyKey } = await c.req.json();
    const old = await checkKey(idempotencyKey);
    if (old) return c.json(old);
    const result = await db.runTransaction(async (t) => {
      const subRef = db.collection('submissions').doc(submissionId);
      const sub = await t.get(subRef);
      if (!sub.exists) throw new Error('Submission nahi mili');
      if (sub.data().status !== 'waiting_admin') throw new Error('Pehle poster approve karega');
      if (sub.data().posterDecision !== 'approve') throw new Error('Poster ne reject kiya hai');
      const taskRef = db.collection('tasks').doc(sub.data().taskId);
      const task = await t.get(taskRef);
      const reward = task.data().reward;
      const workerId = sub.data().workerId;
      const workerWalletRef = db.collection('wallets').doc(workerId);
      const workerWallet = await t.get(workerWalletRef);
      t.update(taskRef, { remainingHeld: task.data().remainingHeld - reward });
      t.update(workerWalletRef, { available: (workerWallet.data().available || 0) + reward });
      t.update(subRef, { status: 'done', adminFinalAt: FieldValue.serverTimestamp() });
      return { success: true, workerId, reward };
    });
    await saveKey(idempotencyKey, result);
    return c.json(result);
  } catch (e) { return c.json({ success: false, error: e.message }, 400); }
});

// 4. ADMIN BUY / SELL / WITHDRAW
app.post('/api/admin-buy-sell', async (c) => {
  try {
    const { userId, amount, type, idempotencyKey } = await c.req.json();
    const old = await checkKey(idempotencyKey);
    if (old) return c.json(old);
    const result = await db.runTransaction(async (t) => {
      const walletRef = db.collection('wallets').doc(userId);
      const wallet = await t.get(walletRef);
      const available = wallet.data().available || 0;
      if (type === 'buy') {
        t.update(walletRef, { available: available + amount });
      } else {
        if (available < amount) throw new Error('Balance kam hai');
        t.update(walletRef, { available: available - amount });
      }
      const logRef = db.collection('transactions').doc();
      t.set(logRef, { userId, amount, type, createdAt: FieldValue.serverTimestamp() });
      return { success: true, userId, amount, type, newBalance: type === 'buy' ? available + amount : available - amount };
    });
    await saveKey(idempotencyKey, result);
    return c.json(result);
  } catch (e) { return c.json({ success: false, error: e.message }, 400); }
});


// Koyeb / Local ke liye Server Start - Netlify isko ignore karega
const port = process.env.PORT || 3000;
if (!process.env.NETLIFY && !process.env.CF_WORKER) {
  serve({ fetch: app.fetch, port });
  console.log('Server chal raha hai - Port: ' + port);
}
export default app;
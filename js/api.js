// js/api.js - Frontend -> Teenon Server
const SERVERS = [
  "https://tumhara-app.netlify.app",   // 1. Netlify - Main
  "https://tumhara-app.koyeb.app",     // 2. Koyeb - Backup 1
  "https://tumhara-app.workers.dev"    // 3. Cloudflare - Backup 2
];

function makeKey() {
  return 'req_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

async function callAPI(path, body) {
  const data = { ...body, idempotencyKey: makeKey() };
  for (let url of SERVERS) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(url + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (!res.ok) throw new Error('Fail');
      return await res.json();
    } catch (e) { continue; }
  }
  throw new Error('Teenon Server fail - Dobara try karo');
}
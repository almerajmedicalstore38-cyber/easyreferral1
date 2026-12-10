// js/api.js - Frontend -> Server - FINAL READY
const SERVERS = [
  "https://remarkable-pony-3929df.netlify.app", // 1. Netlify - Main - LIVE
  "", // 2. Koyeb - Abhi Band Hai - Baad Me Dalenge
  ""  // 3. Cloudflare - Abhi Band Hai - Baad Me Dalenge
];

function makeKey() {
  return 'req_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

async function callAPI(path, body) {
  const data = { ...(body || {}), idempotencyKey: makeKey() };
  
  // Khaali Server Ko Chhodo - Sirf Asli Wale Pe Jao
  const liveServers = SERVERS.filter(s => s && s.startsWith("http"));
  if (liveServers.length === 0) throw new Error('Server link nahi mila');

  for (let url of liveServers) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(url + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (!res.ok) throw new Error('Fail ' + res.status);
      return await res.json();
    } catch (e) {
      console.log('Server fail, agla try...', e.message);
      continue;
    }
  }
  throw new Error('Server fail - Dobara try karo');
}

// Sab Jagah Isi Se Call Hoga
window.callAPI = callAPI;
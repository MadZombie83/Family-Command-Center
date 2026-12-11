import type { FastifyReply } from 'fastify';

const script = `
'use strict';
document.querySelector('[data-address]').textContent = window.location.origin;
document.querySelector('[data-app]').href = 'fcc://connect?server=' + encodeURIComponent(window.location.origin);
if (!/Android/i.test(navigator.userAgent)) document.querySelector('[data-app]').hidden = true;
if (window.FCCAndroid && typeof window.FCCAndroid.changeServer === 'function') {
  document.querySelector('[data-app]').hidden = true;
  document.querySelector('[data-browser]').textContent = 'Continue in FCC';
}
if (window.FCCAndroid && typeof window.FCCAndroid.scanQr === 'function') {
  const scan = document.querySelector('[data-scan]'); scan.hidden = false;
  scan.addEventListener('click', () => window.FCCAndroid.scanQr());
}
`;

export function sendConnectScript(reply: FastifyReply) {
  return reply.type('application/javascript; charset=utf-8').send(script);
}

export function sendConnectPage(reply: FastifyReply) {
  return reply.type('text/html; charset=utf-8').send(`<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect to FCC</title>
<style>
*{box-sizing:border-box}html,body{margin:0;background:#101b24;color:#f1f5f9;font:18px system-ui,sans-serif}body{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}main{width:100%;max-width:32rem}h1{font-size:32px;line-height:1.2}p{line-height:1.5}code{display:block;overflow-wrap:anywhere;padding:16px;background:#1b2c38;border-radius:12px}a,button{display:block;width:100%;font:inherit;cursor:pointer;text-align:center;padding:16px;margin:14px 0;border:1px solid #8ba3b5;border-radius:12px;background:#69d0c0;color:#101b24;text-decoration:none;font-weight:650}a.secondary{background:transparent;color:#f1f5f9}a:focus,button:focus{outline:3px solid #facc15;outline-offset:4px}[hidden]{display:none!important}
</style><script src="/connect.js" defer></script></head><body><main>
<h1>Connect to FCC</h1><p>This is the household server you scanned.</p><code data-address></code>
<a data-app>Open in FCC app</a><a class="secondary" data-browser href="/">Continue in browser</a><button data-scan hidden>Scan invitation QR</button>
<p>Connecting chooses a server. Sign in or accept your private invitation to access the household.</p>
</main></body></html>`);
}

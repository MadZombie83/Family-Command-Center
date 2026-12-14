import type { FastifyReply } from 'fastify';

const televisionScript = `
'use strict';
const status = document.querySelector('[role="status"]');
const image = document.querySelector('img');
const reference = document.querySelector('[data-reference]');
const again = document.querySelector('[data-again]');
let generation = 0;
let timer;
// The same persistent key the app uses. Sending it with the redeem request
// binds this TV session to this screen, so another client cannot choose the
// mode later by sending a different key.
const TV_KEY = (() => {
  try {
    let key = localStorage.getItem('fcc.frame.device');
    if (!key || key.length < 8) {
      key = (window.crypto && crypto.randomUUID && crypto.randomUUID()) ||
        ('frame_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10));
      localStorage.setItem('fcc.frame.device', key);
    }
    return key;
  } catch (error) {
    return '';
  }
})();
async function post(path, body) {
  const response = await fetch('/api/device-connect/' + path, { method: 'POST', headers: {'Content-Type':'application/json', ...(TV_KEY ? {'x-fcc-tv-key': TV_KEY} : {})}, body: JSON.stringify(body), cache: 'no-store' });
  const result = await response.json();
  if (!response.ok) { const error = new Error(result.message || 'Connection unavailable.'); error.status = response.status; throw error; }
  return result;
}
async function start() {
  const current = ++generation;
  clearTimeout(timer); image.hidden = true; image.removeAttribute('src'); reference.textContent = ''; again.disabled = true;
  status.textContent = 'Preparing a secure connection…';
  try {
    const pair = await post('start', {});
    if (current !== generation) return;
    image.src = pair.qr; image.hidden = false;
    reference.textContent = 'TV reference: ' + pair.displayCode + ' · valid for 10 minutes';
    status.textContent = 'Scan with a signed-in parent’s phone, then tap Approve TV. No code to type.';
    again.disabled = false;
    again.focus();
    async function poll() {
      if (current !== generation) return;
      if (Date.now() >= Date.parse(pair.expiresAt)) { image.hidden = true; image.removeAttribute('src'); status.textContent = 'This QR code expired. Show a new QR code.'; return; }
      try {
        const result = await post('status', { token: pair.token });
        if (current !== generation) return;
        if (result.status === 'approved') {
          await post('redeem', { token: pair.token });
          if (current === generation) window.location.replace('/?tv=1');
          return;
        }
        status.textContent = 'Scan with a signed-in parent’s phone, then tap Approve TV. No code to type.';
      } catch (error) {
        if (current !== generation) return;
        // A lost redeem response may already have installed the session cookie.
        try {
          const session = await fetch('/api/auth/session', {cache:'no-store'}).then(response => response.json());
          if (session.authenticated && session.device === 'tv') { window.location.replace('/?tv=1'); return; }
        } catch {}
        if (error.status === 410 || error.status === 403) { image.hidden = true; image.removeAttribute('src'); status.textContent = error.message; return; }
        status.textContent = 'Reconnecting to the household server…';
      }
      if (current === generation) timer = setTimeout(poll, 2000);
    }
    timer = setTimeout(poll, 1000);
  } catch (error) { if (current === generation) { status.textContent = error.message; again.disabled = false; } }
}
again.addEventListener('click', start);
document.querySelector('[data-back]').addEventListener('click', () => {
  if (window.FCCAndroid && typeof window.FCCAndroid.changeServer === 'function') window.FCCAndroid.changeServer();
  else window.history.back();
});
window.addEventListener('pagehide', () => { generation++; clearTimeout(timer); });
document.addEventListener('keydown', event => {
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); document.querySelector('[data-back]').focus(); }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); again.focus(); }
  if (event.keyCode === 10009 || event.key === 'GoBack' || event.key === 'Escape') { event.preventDefault(); window.history.back(); }
});
start();
`;

const approvalScript = `
'use strict';
const token = window.location.hash.slice(1);
window.history.replaceState(null, '', '/device-approve');
const status = document.querySelector('[role="status"]');
const approve = document.querySelector('[data-approve]');
const openApp = document.querySelector('[data-app]');
let submitting = false;
if (/^[A-Za-z0-9_-]{43}$/.test(token)) {
  openApp.href = 'fcc://approve-device?server=' + encodeURIComponent(window.location.origin) + '#' + token;
  openApp.hidden = !!window.FCCAndroid || !/Android/i.test(navigator.userAgent);
  async function post(path) {
    const response = await fetch('/api/device-connect/' + path, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({token}), cache:'no-store', referrerPolicy:'no-referrer' });
    const result = await response.json();
    if (!response.ok) throw new Error(response.status === 401 || response.status === 403
      ? 'Use a phone already signed in as a parent. If you use the FCC Android app, choose Open in FCC app below.' : result.message || 'This connection is unavailable.');
    return result;
  }
  post('inspect').then(result => {
    if (result.status !== 'pending') { status.textContent = 'This television is already approved.'; return; }
    status.textContent = 'Approve the television in front of you. Its reference should match ' + result.displayCode + '.';
    approve.hidden = false; approve.focus();
  }).catch(error => { status.textContent = error.message; });
  approve.addEventListener('click', async () => {
    if (submitting) return;
    submitting = true; approve.disabled = true;
    try { await post('approve'); status.textContent = 'TV approved. It will connect automatically.'; approve.hidden = true; openApp.hidden = true; }
    catch (error) { status.textContent = error.message; approve.disabled = false; submitting = false; }
  });
} else status.textContent = 'Scan the QR code shown on your TV to approve its connection.';
`;

export function sendDeviceConnectScript(reply: FastifyReply, approval: boolean) {
  return reply.type('application/javascript; charset=utf-8').send(approval ? approvalScript : televisionScript);
}

export function sendDeviceConnectPage(reply: FastifyReply, approval = false) {
  return reply.type('text/html; charset=utf-8').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${approval ? 'Approve TV' : 'Connect your TV'}</title>
<style>
* { box-sizing:border-box; } html,body { margin:0; min-height:100%; background:#101b24; color:#f1f5f9; font-family:system-ui,sans-serif; }
body { min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px; }
main { width:100%; max-width:${approval ? '34rem' : '70rem'}; text-align:center; }
h1 { margin:0 0 20px; font-size:${approval ? '32px' : '44px'}; } p { line-height:1.5; font-size:${approval ? '19px' : '26px'}; }
img { width:360px; max-width:80vw; height:auto; image-rendering:pixelated; border:12px solid white; background:white; }
button,a { display:inline-block; padding:14px 22px; margin:8px; border:1px solid #8ba3b5; border-radius:10px; font:inherit; font-size:20px; text-decoration:none; color:#101b24; background:#69d0c0; cursor:pointer; }
button:focus,a:focus { outline:3px solid #facc15; outline-offset:4px; } button:disabled { opacity:.6; } [hidden] { display:none !important; }
</style><script src="/${approval ? 'device-approve' : 'device-connect'}.js" defer></script></head>
<body><main><h1>${approval ? 'Approve TV' : 'Connect your TV'}</h1>
<p role="status">${approval ? 'Checking this TV connection…' : 'Preparing a secure connection…'}</p>
${approval ? '<button data-approve hidden>Approve TV</button><a data-app hidden>Open in FCC app</a>' : '<img alt="Scan to approve this television" hidden><p data-reference></p><button data-again>Show a new QR code</button><button data-back>Change server</button>'}
</main></body></html>`);
}

import type { FastifyReply } from 'fastify';
const INVITATION_REQUIRED = 'Use the private link from your household administrator.';

const script = `
'use strict';
const secret = window.location.hash.slice(1);
const tv = new URLSearchParams(window.location.search).get('tv') === '1';
if (tv) document.documentElement.setAttribute('data-tv', '1');
window.history.replaceState(null, '', '/household-invite' + (tv ? '?tv=1' : ''));
const button = document.querySelector('button');
const openApp = document.querySelector('[data-invitation-app]');
const scan = document.querySelector('[data-scan]');
if (scan && window.FCCAndroid && typeof window.FCCAndroid.scanQr === 'function') {
  scan.hidden = false; scan.addEventListener('click', () => window.FCCAndroid.scanQr());
}
const status = document.querySelector('[role="status"]');
if (/^[A-Za-z0-9_-]{43}$/.test(secret)) {
  button.hidden = false;
  const androidBrowser = !window.FCCAndroid && /Android/i.test(navigator.userAgent);
  if (openApp && androidBrowser) {
    openApp.href = 'fcc://invite?server=' + encodeURIComponent(window.location.origin) + '#' + secret;
    openApp.hidden = false;
  }
  if (tv) button.focus();
  status.textContent = window.FCCAndroid ? 'Accept this invitation to sign in inside the FCC app.' : androidBrowser ? 'Choose where to sign in. Open in FCC app before accepting if you use the Android app, or accept here to continue in this browser.' : 'Accept this invitation, then sign in to your household.';
  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = 'Checking your invitation…';
    try {
      const response = await fetch('/api/household-access/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: secret }),
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      });
      if (response.ok) {
        window.location.replace(tv ? '/?tv=1' : '/');
        return;
      }
      if (response.status === 410) {
        button.hidden = true;
        status.textContent = 'This link is unavailable. Ask your household administrator for a new link.';
      } else {
        status.textContent = 'The invitation could not be checked. Try again in a few minutes.';
      }
    } catch {
      status.textContent = 'Check your connection and try again.';
    } finally {
      button.disabled = false;
    }
  });
}
`;

const connectScript = `
'use strict';
const form = document.querySelector('form');
const status = document.querySelector('[role="status"]');
const input = document.querySelector('input');
const tv = new URLSearchParams(window.location.search).get('tv') === '1';
if (tv) document.documentElement.setAttribute('data-tv', '1');
form.addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const invitation = new URL(input.value.trim());
    if (invitation.origin !== window.location.origin || invitation.pathname !== '/household-invite' ||
        invitation.username || invitation.password || invitation.search || !/^#[A-Za-z0-9_-]{43}$/.test(invitation.hash)) throw new Error();
    input.value = '';
    if (tv) invitation.search = '?tv=1';
    window.location.assign(invitation.href);
  } catch {
    status.textContent = 'Paste a private invitation link for this server. Ask your household administrator for a new link if needed.';
  }
});
const change = document.querySelector('[data-change-server]');
const scan = document.querySelector('[data-scan]');
if (scan && window.FCCAndroid && typeof window.FCCAndroid.scanQr === 'function') {
  scan.hidden = false; scan.addEventListener('click', () => window.FCCAndroid.scanQr());
}
if (window.FCCAndroid && typeof window.FCCAndroid.changeServer === 'function') {
  change.hidden = false;
  change.addEventListener('click', () => window.FCCAndroid.changeServer());
}
document.addEventListener('keydown', (event) => {
  if (tv && (event.keyCode === 40 || event.key === 'ArrowDown')) {
    event.preventDefault();
    input.blur();
    form.querySelector('button').focus();
  } else if (tv && (event.keyCode === 38 || event.key === 'ArrowUp')) {
    event.preventDefault();
    input.focus();
  }
  if (tv && (event.keyCode === 10009 || event.key === 'GoBack' || event.key === 'Escape')) {
    event.preventDefault();
    if (document.activeElement === input) input.blur();
    else window.history.back();
  }
});
`;

export function sendPublicConnectScript(reply: FastifyReply) {
  return reply.type('application/javascript; charset=utf-8').send(connectScript);
}

export function sendInvitationScript(reply: FastifyReply) {
  return reply.header('Cache-Control', 'no-store').type('text/javascript; charset=utf-8').send(script);
}

/**
 * The page an unsigned browser gets at the public address. It is a welcome page,
 * not a dead end: when the household allows sign-in from the internet, members
 * get a Sign in button here as well as the invitation form. The household's own
 * setting decides — `/sign-in` answers the same allowance on the server, so the
 * button is only offered when pressing it can work.
 */
export function sendPublicWelcome(reply: FastifyReply, invitation: boolean, options: { signIn?: boolean } = {}) {
  const signIn = !invitation && options.signIn === true;
  const note = signIn
    ? 'This household is private. Sign in with your profile if you are a member, or open the private invitation link your administrator sent.'
    : INVITATION_REQUIRED;
  return reply
    .header('Cache-Control', 'no-store')
    .header('X-Robots-Tag', 'noindex, nofollow')
    .type('text/html; charset=utf-8')
    .send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${invitation ? 'Household invitation' : 'Welcome'}</title>
<style>
  :root { color-scheme: dark; font-family: system-ui, sans-serif; background: #101b24; color: #f1f5f9; }
  body { min-height: 100vh; min-height: 100dvh; margin: 0; display: flex; align-items: center; justify-content: center; background: #101b24; color: #f1f5f9; }
  main { box-sizing: border-box; width: 100%; max-width: 36rem; padding: 2rem; }
  h1 { font-size: 2.25rem; letter-spacing: -.045em; margin: 0 0 .75rem; }
  p { line-height: 1.6; }
  button, input, a { box-sizing: border-box; font: inherit; padding: .8rem 1rem; border-radius: .4rem; border: 1px solid #8ba3b5; }
  button { cursor: pointer; background: #69d0c0; color: #101b24; margin-top: .8rem; }
  input { display: block; width: 100%; margin-top: .5rem; background: #1b2c38; color: #f1f5f9; }
  a { display: inline-block; text-decoration: none; color: #101b24; background: #69d0c0; margin: .5rem .5rem .5rem 0; }
  a.sign-in { color: #f1f5f9; background: transparent; border-color: #69d0c0; font-weight: 600; }
  p.or { margin: 1.5rem 0 0; color: #9fb3c3; }
  p:not(.or) + form { margin-top: 1.5rem; }
  label { display: block; margin-top: 1.5rem; }
  button:focus, input:focus { outline: 3px solid #facc15; outline-offset: 3px; }
  [hidden] { display: none !important; }
  html[data-tv='1'] body { font-size: 26px; }
  html[data-tv='1'] main { max-width: 52rem; }
</style>
${invitation ? '<script src="/household-invite.js" defer></script>' : '<script src="/public-connect.js" defer></script>'}
</head>
<body>
<main>
  <h1>${invitation ? 'Household invitation' : 'Welcome'}</h1>
  <p role="status">${note}</p>
  ${signIn ? '<a class="sign-in" href="/sign-in">Sign in</a>' : ''}
  ${invitation ? '<a data-invitation-app hidden>Open invitation in FCC app</a><button type="button" hidden>Accept invitation</button>' : `${signIn ? '<p class="or">Or open an invitation link:</p>' : ''}<form autocomplete="off">
    <label for="invitation">Private invitation link</label>
    <input id="invitation" type="url" autocomplete="off" autocapitalize="off" spellcheck="false" required placeholder="Paste the link from your household administrator" />
    <button type="submit">Open invitation</button>
  </form><button type="button" data-change-server hidden>Change server address</button>`}
  <button type="button" data-scan hidden>Scan an invitation or server QR</button>
</main>
</body>
</html>`);
}

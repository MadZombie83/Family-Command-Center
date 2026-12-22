import { ViewportBackground } from './components/ViewportBackground.js';
import { isTvModeLocked } from './lib/tv-mode.js';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App.js';
import { AppProvider } from './lib/store.js';
import { BrandingProvider } from './lib/branding.js';
import { applyTheme, loadAppearance } from './lib/appearance.js';
import { installErrorCapture } from './lib/bug-report.js';
// Open-licensed families bundled locally (SIL OFL): no network, no CDN.
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/source-serif-4/wght.css';
import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
import './styles/base.css';
import './styles/components.css';
import './styles/pages.css';
import './styles/setup.css';
import './styles/appearance.css';
import './styles/tv.css';
import './styles/kiosk.css';
import './styles/family-frame.css';
import './styles/community.css';
import './styles/modules.css';

const params = new URLSearchParams(window.location.search);
const explicitTv = params.get('tv') === '1' || params.get('mode') === 'tv';
const explicitWeb = params.get('tv') === '0' || params.get('mode') === 'web';
const explicitKiosk = params.get('kiosk') === '1';
const tvEnvironment =
  window.location.hostname === 'tv' ||
  /Tizen|SMART-TV|SmartTV|Web0S|Android TV|Google TV/i.test(navigator.userAgent);
const storedMode = localStorage.getItem('fcc.mode');

// A TV shell keeps its mode across reloads, but an ordinary browser must be able
// to leave TV mode simply by removing ?tv=1 from the address. Explicit ?tv=0
// also works everywhere.
const tvLocked = isTvModeLocked();
const isTv = tvLocked || explicitTv || explicitKiosk || (!explicitWeb && tvEnvironment && storedMode === 'tv');

document.documentElement.dataset.mode = isTv ? 'tv' : 'web';
// Before the first paint, so a light-themed phone never flashes the dark default.
applyTheme(loadAppearance().theme);
if (tvLocked || explicitTv || explicitKiosk) localStorage.setItem('fcc.mode', 'tv');
else if (explicitWeb || !tvEnvironment) localStorage.setItem('fcc.mode', 'web');

// Remember the last few error messages (message only, redacted) so a bug
// report can include them without keeping logs or reading app data.
installErrorCapture();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ViewportBackground />
    <div className="application-content">
    <BrowserRouter>
      <AppProvider>
        <BrandingProvider>
          <App tv={isTv} />
        </BrandingProvider>
      </AppProvider>
    </BrowserRouter>
    </div>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

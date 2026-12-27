import { DisplayVisuals } from './components/DisplayVisuals.js';
import { TvExitConfirm } from './components/TvExitConfirm.js';
import { TvProfilePicker } from './pages/TvProfiles.js';
import { isTvModeLocked } from './lib/tv-mode.js';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { AppShell, ModuleGate, Toasts, TvHint, exitTvMode } from './components/Layout.js';
import { Icon } from './components/Icon.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { DEFAULT_APPEARANCE, bootstrapAppearance, loadAppearance } from './lib/appearance.js';
import { followsHouseholdAppearance } from '../../shared/display.js';
import { useBranding } from './lib/branding.js';
import { BrandMark } from './components/ui.js';
import { ThemeSplash } from './components/BrandArtwork.js';
import { useApp } from './lib/store.js';
import { useSpatialNavigation, useTvFocusClass } from './lib/spatial.js';
import { DashboardPage } from './pages/Dashboard.js';
import { CalendarPage } from './pages/Calendar.js';
import { ChoresPage } from './pages/Chores.js';
import { CookbookPage } from './pages/Cookbook.js';
import { GroceriesPage } from './pages/Groceries.js';
import { BillsPage } from './pages/Bills.js';
import { TripsPage } from './pages/Trips.js';
import { SettingsPage } from './pages/Settings.js';
import { ServerSetupPage } from './pages/ServerSetup.js';
import { LoginPage } from './pages/Login.js';
import { TvPairingPage } from './pages/TvPairing.js';
import { SetupPage } from './pages/Setup.js';
import { InvitePage } from './pages/Invite.js';
import { AboutPage, PrivacyPage, TermsPage } from './pages/Legal.js';
import { HelpPage } from './pages/Help.js';
import { KioskPage } from './pages/Kiosk.js';
import { MessagesPage } from './pages/Messages.js';
import { AlertsPage } from './pages/Alerts.js';
import { ReadingPage } from './pages/Reading.js';
import { FamilyFrameView } from './pages/FamilyFrame.js';
import { FrameUploadPage } from './pages/FrameUpload.js';
import type { FrameDeviceSettings } from '../../shared/frame.js';
import { frameDeviceKey, frameScreenQuery } from './lib/frame-device.js';
import { isFrameOverlayOpen } from './lib/frame-overlay.js';

export function App({tv}:{tv:boolean}) { return <><DisplayVisuals/><AppScreens tv={tv}/><TvExitConfirm/></>; }

function FrameScreen({ onExit }: { onExit: () => void }) {
  return <FamilyFrameView deviceKey={frameDeviceKey()} onExit={onExit} />;
}

function AppScreens({ tv }: { tv: boolean }) {
  const { status, error, refresh, loading, bootstrap } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const [viewerPicker, setViewerPicker] = useState(() => tv && new URLSearchParams(window.location.search).get('kiosk') !== '1');
  const firstRouteIndex = useRef(Number(window.history.state?.idx ?? 0));
  const [kiosk, setKiosk] = useState(() => {
    if (!tv) return false;
    const param = new URLSearchParams(window.location.search).get('kiosk');
    return param === '1' || localStorage.getItem('fcc.kiosk') === '1';
  });
  // A tablet or computer can be locked into Kiosk Studio from Settings. The
  // server remembers that choice by device, so it follows every route, reload,
  // cleared browser data and fresh sign-in until a parent unlocks the tablet
  // from another screen.
  const lockedKiosk = bootstrap?.kioskLocked === true;
  // A television or a kiosk screen shows the household's saved look, unless the
  // household switched sharing off. Phones and computers keep their own theme
  // and colours, unless the household turns on one server-wide look for every
  // device.
  const householdSettings = bootstrap?.household?.settings;
  const allDevicesFollow = householdSettings?.displayAppearanceSharedAll === true;
  const managedDisplay = followsHouseholdAppearance(
    householdSettings,
    Boolean((tv && bootstrap?.device === 'tv') || isTvModeLocked() || kiosk || lockedKiosk),
  );
  // A person who cannot get phone approval can sign in on the TV with the
  // remote's number pad instead.
  const [tvPinSignIn, setTvPinSignIn] = useState(false);
  useSpatialNavigation(tv);
  useTvFocusClass(tv);

  // A locked tablet uses the TV layout once signed in, even when it opened an
  // ordinary web address. Keep the sign-in screen in web mode so a new sign-in
  // stays a tablet session, and put the document back into web mode when a
  // parent unlocks it.
  useEffect(() => {
    if (tv) return;
    document.documentElement.dataset.mode = lockedKiosk && status === 'ready' ? 'tv' : 'web';
  }, [tv, lockedKiosk, status]);

  // A TV that is set to photos opens them by itself. Kiosk mode runs the same
  // check in its own wrapper; this covers a TV that boots to the dashboard.
  const startupChecked = useRef(false);
  useEffect(() => {
    if (!tv || kiosk || startupChecked.current || bootstrap?.device !== 'tv' || bootstrap.tvViewerMode) return;
    startupChecked.current = true;
    // `screen=1` also puts this TV in the household's kiosk screen list.
    fetch(`/api/frame/device?${frameScreenQuery()}`, { credentials: 'include' })
      .then((response) => (response.ok ? (response.json() as Promise<FrameDeviceSettings>) : null))
      .then((settings) => {
        if (settings?.startOnPhotos && settings.albumId) navigate('/frame');
      })
      .catch(() => {
        /* photos are optional; a TV without them stays on the calendar */
      });
  }, [tv, kiosk, bootstrap?.device, bootstrap?.tvViewerMode, navigate]);

  const finishViewerSelection = (familyDisplay = false) => {
    setViewerPicker(false);
    setKioskMode(familyDisplay);
    // Keep the TV shell and any other query in the address. Dropping ?tv=1
    // after sign-in made later API calls look like an ordinary browser. A
    // family overview stays in Kiosk mode after a reload.
    const search = new URLSearchParams(window.location.search);
    if (familyDisplay) search.set('kiosk', '1');
    else search.delete('kiosk');
    const query = search.toString();
    navigate({ pathname: '/', search: query ? `?${query}` : '' }, { replace: true });
  };

  const setKioskMode = (next: boolean) => {
    localStorage.setItem('fcc.kiosk', next ? '1' : '0');
    const url = new URL(window.location.href);
    if (next) url.searchParams.set('kiosk', '1');
    else {
      url.searchParams.delete('kiosk');
      // Only a real TV keeps the TV address. A kiosk preview on a phone or
      // computer returns to the normal web address and must not look like a TV
      // session on the next sign-in.
      const params = new URLSearchParams(window.location.search);
      const realTv = isTvModeLocked()
        || bootstrap?.device === 'tv'
        || params.get('tv') === '1'
        || params.get('mode') === 'tv';
      if (realTv) {
        url.searchParams.delete('mode');
        url.searchParams.set('tv', '1');
      } else {
        url.searchParams.delete('tv');
        url.searchParams.delete('mode');
      }
    }
    window.history.replaceState(window.history.state, '', url.toString());
    setKiosk(next);
  };

  useEffect(() => {
    if (!tv) return;
    const profiles = () => {
      if (bootstrap?.device === 'tv') {
        setViewerPicker(true);
        if (bootstrap.tvFamilyMode) setKioskMode(false);
      }
    };
    const home = () => { setKioskMode(false); navigate('/'); window.scrollTo(0,0); };
    const back = () => {
      // The photos own Back while they are open; they close themselves.
      if (isFrameOverlayOpen()) return;
      if (document.querySelector('.modal-backdrop, [role="dialog"]')) return;
      // An open kiosk recipe/detail view takes Back before the TV shell does.
      const claimed = new CustomEvent('fcc:kiosk-back', { cancelable: true });
      window.dispatchEvent(claimed);
      if (claimed.defaultPrevented) return;
      if (viewerPicker && bootstrap?.device === 'tv') return;
      if (bootstrap?.tvFamilyMode) { setViewerPicker(true); setKioskMode(false); return; }
      if (bootstrap?.tvViewerMode) { setViewerPicker(true); return; }
      const path = window.location.pathname;
      if (path === '/') { profiles(); return; }
      const index = Number(window.history.state?.idx ?? firstRouteIndex.current);
      if (index > firstRouteIndex.current) navigate(-1);
      else navigate('/', { replace:true });
    };
    const resume=()=>{if(document.hidden&&bootstrap?.device==='tv'){setViewerPicker(true);}};
    document.addEventListener('visibilitychange',resume);
    window.addEventListener('fcc:tv-back',back); window.addEventListener('fcc:tv-home',home); window.addEventListener('fcc:tv-profiles',profiles);
    return () => { document.removeEventListener('visibilitychange',resume);window.removeEventListener('fcc:tv-back',back);window.removeEventListener('fcc:tv-home',home);window.removeEventListener('fcc:tv-profiles',profiles); };
  }, [tv,viewerPicker,bootstrap?.device,bootstrap?.tvViewerMode,bootstrap?.tvFamilyMode,bootstrap?.tvViewerAvailable,location.pathname,navigate]);

  // Phone preferences stay local unless the household shares its look with every
  // device. TVs and kiosks follow the server-managed display look.
  useEffect(() => {
    if (!managedDisplay) void bootstrapAppearance();
  }, [managedDisplay]);

  useEffect(() => {
    if (managedDisplay && bootstrap?.household) {
      const householdLook = householdSettings?.displayAppearance;
      void bootstrapAppearance(householdLook ?? (allDevicesFollow ? DEFAULT_APPEARANCE : loadAppearance()));
    }
  }, [managedDisplay, allDevicesFollow, householdSettings?.displayAppearance, bootstrap?.household]);

  useEffect(() => {
    const onUnauthorized = () => void refresh();
    window.addEventListener('fcc:unauthorized', onUnauthorized);
    return () => window.removeEventListener('fcc:unauthorized', onUnauthorized);
  }, [refresh]);

  // Distribution-facing pages stay available without a household session; a
  // privacy-policy URL in particular must be readable before sign-in.
  if (location.pathname === '/help') return <HelpPage />;
  if (location.pathname === '/about') return <AboutPage />;
  if (location.pathname === '/privacy') return <PrivacyPage />;
  if (location.pathname === '/terms') return <TermsPage />;

  // A guest link is deliberately outside the household session: it works signed
  // out, and shows one event rather than the app.
  if (location.pathname.startsWith('/invite/')) {
    return <InvitePage token={decodeURIComponent(location.pathname.slice('/invite/'.length))} />;
  }
  // An upload invite is the same idea: no session, one album, write only.
  if (location.pathname.startsWith('/frame-upload/')) {
    return <FrameUploadPage token={decodeURIComponent(location.pathname.slice('/frame-upload/'.length))} />;
  }

  if (status === 'loading' || (loading && status === 'ready' && false)) return <Splash />;
  if (status === 'setup') return <SetupPage />;
  // A television usually pairs itself against a parent's phone. The same screen
  // offers a PIN typed with the remote's number pad, for a TV whose approval is
  // not at hand.
  if (status === 'login') {
    // A locked tablet that cleared its browser data needs to sign in again.
    // Keep the ordinary sign-in screen even if the address asks for TV mode;
    // the server will hold the account in Kiosk Studio after sign-in.
    if (bootstrap?.kioskLocked) return <LoginPage tv={false} />;
    if (!tv || (bootstrap?.remoteSignIn && !isTvModeLocked())) return <LoginPage tv={tv} />;
    return tvPinSignIn
      ? <LoginPage tv={tv} />
      : <TvPairingPage onPin={() => setTvPinSignIn(true)} />;
  }
  if (status === 'error') {
    return (
      <div className="auth-screen">
        <div className="auth-card auth-card--narrow">
          <div className="auth-brand">
            <span className="brand__mark">
              <Icon name="wifiOff" size={24} />
            </span>
            <div>
              <div className="auth-brand__title">Cannot reach the household server</div>
              <div className="auth-brand__sub">{error ?? 'Check that the server is running on your network.'}</div>
            </div>
          </div>
          <button className="btn btn--primary" onClick={() => void refresh()} data-focusable>
            <Icon name="refresh" size={16} /> Try again
          </button>
          <p className="auth-hint" style={{ marginTop: 12 }}>
            On the server computer run <code>npm start</code> (or <code>systemctl --user status family-command-center</code>), then
            reload. Your data is safe on disk.
          </p>
        </div>
      </div>
    );
  }

  // A server-locked tablet stays in Kiosk Studio even when it opens a TV
  // address or signs in again, so this branch comes before TV navigation.
  if (lockedKiosk) {
    return <KioskPage locked onExit={() => undefined} onExitTv={() => undefined} />;
  }

  if (tv && bootstrap?.device === 'tv' && (viewerPicker || bootstrap.tvViewerAvailable === false)) {
    return <TvProfilePicker onSelected={finishViewerSelection} />;
  }
  // A signed-in person gets the same Kiosk Studio display as the household: the
  // saved pages, rotation, layouts and display protection. Exit kiosk returns to
  // the profile picker so the next person can sign in.
  if (tv && bootstrap?.tvViewerMode) {
    return <KioskPage key={bootstrap.tvViewerId} onExit={() => setViewerPicker(true)} onExitTv={exitTvMode} />;
  }
  if (tv && bootstrap?.tvFamilyMode && !viewerPicker) {
    return <KioskPage key="family-overview" onExit={() => { setViewerPicker(true); setKioskMode(false); }} onExitTv={exitTvMode} />;
  }

  if (kiosk) {
    return <KioskPage onExit={() => setKioskMode(false)} onExitTv={exitTvMode} />;
  }

  return (
    <>
      <AppShell tv={tv}>
        {tv ? <TvHint onToggleKiosk={() => setKioskMode(true)} /> : null}
        <ErrorBoundary resetKey={location.pathname}>
          <Routes>
            <Route path="/" element={<DashboardPage tv={tv} />} />
            <Route path="/calendar" element={<ModuleGate moduleId="calendar"><CalendarPage /></ModuleGate>} />
            <Route path="/chores" element={<ModuleGate moduleId="chores"><ChoresPage /></ModuleGate>} />
            <Route path="/groceries" element={<ModuleGate moduleId="groceries"><GroceriesPage tv={tv} /></ModuleGate>} />
            <Route path="/cookbook" element={<ModuleGate moduleId="cookbook"><CookbookPage /></ModuleGate>} />
            <Route path="/cookbook/:id" element={<ModuleGate moduleId="cookbook"><CookbookPage /></ModuleGate>} />
            <Route path="/bills" element={<ModuleGate moduleId="finances"><BillsPage /></ModuleGate>} />
            <Route path="/trips" element={<ModuleGate moduleId="trips"><TripsPage /></ModuleGate>} />
            <Route path="/reading" element={<ModuleGate moduleId="reading"><ReadingPage /></ModuleGate>} />
            <Route path="/frame" element={<ModuleGate moduleId="frame"><FrameScreen onExit={() => navigate(-1)} /></ModuleGate>} />
            <Route path="/messages" element={<ModuleGate moduleId="messages"><MessagesPage /></ModuleGate>} />
            <Route path="/alerts" element={<ModuleGate moduleId="alerts"><AlertsPage /></ModuleGate>} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/settings/network" element={<ServerSetupPage />} />
            <Route path="*" element={<DashboardPage tv={tv} />} />
          </Routes>
        </ErrorBoundary>
      </AppShell>
      <Toasts />
    </>
  );
}

function Splash() {
  const { branding } = useBranding();
  return (
    <div className={`auth-screen ${branding.splash ? 'auth-screen--branded' : 'auth-screen--themed'}`}>
      {branding.splash ? (
        <div className="auth-screen__backdrop" style={{ backgroundImage: `url("${branding.splash}")` }} aria-hidden="true" />
      ) : (
        <ThemeSplash />
      )}
      <div className="splash__content">
        <BrandMark branding={branding} size={88} />
        <div className="splash__name">{branding.appName}</div>
        {branding.tagline ? <div className="splash__tagline">{branding.tagline}</div> : null}
        <div className="splash__status">Connecting to your household…</div>
        <div className="progress" style={{ width: 180 }}>
          <div className="progress__fill" style={{ width: '60%', animation: 'shimmer 1.2s linear infinite' }} />
        </div>
      </div>
    </div>
  );
}

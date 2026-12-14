import { DisplayVisuals } from './components/DisplayVisuals.js';
import { TvExitConfirm } from './components/TvExitConfirm.js';
import { TvProfilePicker } from './pages/TvProfiles.js';
import { isTvModeLocked } from './lib/tv-mode.js';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { AppShell, Toasts, TvHint, exitTvMode } from './components/Layout.js';
import { Icon } from './components/Icon.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { bootstrapAppearance, loadAppearance } from './lib/appearance.js';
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
  // A television or a kiosk screen shows the household's saved look, unless the
  // household switched sharing off. Phones and computers always keep their own
  // theme and colours, so a person's look never changes another person's phone.
  const followsHouseholdLook = bootstrap?.household?.settings.displayAppearanceShared !== false;
  const managedDisplay = followsHouseholdLook
    && ((tv && bootstrap?.device === 'tv') || isTvModeLocked() || kiosk);
  // A person who cannot get phone approval can sign in on the TV with the
  // remote's number pad instead.
  const [tvPinSignIn, setTvPinSignIn] = useState(false);
  useSpatialNavigation(tv);
  useTvFocusClass(tv);

  // A TV that is set to photos opens them by itself. Kiosk mode runs the same
  // check in its own wrapper; this covers a TV that boots to the dashboard.
  const startupChecked = useRef(false);
  useEffect(() => {
    if (!tv || kiosk || startupChecked.current || bootstrap?.device !== 'tv' || bootstrap.tvViewerMode) return;
    startupChecked.current = true;
    // `screen=1` also puts this TV in the household's screen list.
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
      // A direct ?kiosk=1 launch has no ?tv=1 in the address. Keep the TV
      // layout when returning to the dashboard so a reload stays consistent.
      if (tv) {
        url.searchParams.delete('mode');
        url.searchParams.set('tv', '1');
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

  // Phone preferences stay local; TVs follow the server-managed display look.
  useEffect(() => {
    if (!managedDisplay) void bootstrapAppearance();
  }, [managedDisplay]);

  useEffect(() => {
    if (managedDisplay && bootstrap?.household) {
      void bootstrapAppearance(bootstrap.household.settings.displayAppearance ?? loadAppearance());
    }
  }, [managedDisplay, bootstrap?.household?.settings.displayAppearance]);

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
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/chores" element={<ChoresPage />} />
            <Route path="/groceries" element={<GroceriesPage tv={tv} />} />
            <Route path="/cookbook" element={<CookbookPage />} />
            <Route path="/cookbook/:id" element={<CookbookPage />} />
            <Route path="/bills" element={<BillsPage />} />
            <Route path="/trips" element={<TripsPage />} />
            <Route path="/reading" element={<ReadingPage />} />
            <Route path="/frame" element={<FrameScreen onExit={() => navigate(-1)} />} />
            <Route path="/messages" element={<MessagesPage />} />
            <Route path="/alerts" element={<AlertsPage />} />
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

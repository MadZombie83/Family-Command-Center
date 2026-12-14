import { useCallback, useEffect, useRef, useState } from 'react';
import { isTvModeLocked, requestExitTvApp } from '../lib/tv-mode.js';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Icon, type IconName } from './Icon.js';
import { BrandMark, HeaderScene } from './ui.js';
import { useApp, useResource } from '../lib/store.js';
import { AlertBanner } from './AlertBanner.js';
import { useBranding } from '../lib/branding.js';
import '../styles/community.css';
import { PRODUCT_NAME } from '../../../shared/branding.js';
import { longDate, todayIn } from '../lib/format.js';
import { useDeviceNotifications } from '../lib/device-notifications.js';

const NAV: { to: string; label: string; icon: IconName }[] = [
  { to: '/', label: 'Dashboard', icon: 'dashboard' },
  { to: '/calendar', label: 'Calendar', icon: 'calendar' },
  { to: '/chores', label: 'Chores', icon: 'checkSquare' },
  { to: '/groceries', label: 'Groceries', icon: 'cart' },
  { to: '/cookbook', label: 'Cookbook', icon: 'utensils' },
  { to: '/frame', label: 'Photos', icon: 'image' },
  { to: '/reading', label: 'My Reading', icon: 'book' },
  { to: '/messages', label: 'Messages', icon: 'message' },
  { to: '/bills', label: 'Bills', icon: 'receipt' },
  { to: '/trips', label: 'Trips', icon: 'compass' },
  { to: '/alerts', label: 'Alerts', icon: 'alert' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
  { to: '/help', label: 'Help', icon: 'help' },
];

export function exitTvMode(): void {
  if (isTvModeLocked()) return;
  localStorage.setItem('fcc.mode', 'web');
  localStorage.removeItem('fcc.kiosk');
  const url = new URL(window.location.href);
  url.searchParams.delete('tv');
  url.searchParams.delete('mode');
  url.searchParams.delete('kiosk');
  window.location.replace(url.toString());
}

export function AppHeader({ tv = false }: { tv?: boolean }) {
  const { household, profiles, me, online, queued, bootstrap } = useApp();
  const { branding } = useBranding();
  const tz = household?.timezone ?? 'America/Denver';
  const today = todayIn(tz);
  const navigate = useNavigate();
  const location = useLocation();

  return (
    <header className="app-header">
      <button
        className="brand"
        onClick={() => navigate('/')}
        style={{ padding: 0 }}
        aria-label={`${branding.appName} home`}
        data-focusable
      >
        <BrandMark branding={branding} />
        <span className="brand__title">{branding.appName}</span>
      </button>
      <span className="header__divider" />
      <span className="header__date">{longDate(today, tz)}</span>
      <HeaderScene />
      <div className="header__right">
        {!online ? (
          <span className="offline-badge" title="Changes will sync when the server is reachable">
            <Icon name="wifiOff" size={13} /> Offline{queued > 0 ? ` · ${queued} queued` : ''}
          </span>
        ) : null}
        <button
          className="home-pill"
          onClick={() => navigate('/')}
          aria-current={location.pathname === '/' ? 'page' : undefined}
          data-focusable
        >
          <Icon name="home" size={15} /> Home
        </button>
        <span className="header__divider" />
        <button
          className="family-chip"
          onClick={() => navigate('/settings')}
          aria-label={`Household: ${household?.name ?? 'Household'}. Open household settings.`}
          data-focusable
        >
          <Icon name="users" size={18} />
          <span>
            <span className="family-chip__name" style={{ display: 'block' }}>
              {household?.name ?? 'Household'}
            </span>
            <span className="family-chip__meta">
              {profiles.length} member{profiles.length === 1 ? '' : 's'}
              {me ? ` · ${me.displayName}` : ''}
            </span>
          </span>
        </button>
        {tv ? (
          <div className="tv-header-controls">
            {bootstrap?.device === 'tv' ? <button className="btn btn--sm" onClick={() => window.dispatchEvent(new Event('fcc:tv-profiles'))} data-focusable><Icon name="users" size={18} /> Profiles</button> : null}
            <span className="tv-mode-pill">
              <Icon name="server" size={14} /> TV mode
            </span>
            {isTvModeLocked() ? <button className="btn btn--sm tv-exit-button" onClick={requestExitTvApp} data-focusable aria-label="Exit and close the TV app">
              <Icon name="logout" size={15} /> Exit
            </button> : <button className="btn btn--sm tv-exit-button" onClick={exitTvMode} data-focusable>
              <Icon name="logout" size={15} /> Exit TV
            </button>}
          </div>
        ) : null}
      </div>
    </header>
  );
}

export function Sidebar() {
  const { bootstrap, can } = useApp();
  const { branding } = useBranding();
  const unread = useResource<{ unread: number }>(
    bootstrap?.me ? '/api/messages/unread' : null,
    [],
    { scopes: ['messages'], pollMs: 60_000 },
  );
  const navRef = useRef<HTMLDivElement | null>(null);
  const [navOverflow, setNavOverflow] = useState({ start: false, end: false });
  const updateNavHints = useCallback(() => {
    const el = navRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setNavOverflow((current) => {
      const next = {
        start: el.scrollLeft > 2,
        end: max > 2 && el.scrollLeft < max - 2,
      };
      return current.start === next.start && current.end === next.end ? current : next;
    });
  }, []);

  const navItems = NAV.filter((item) =>
    (item.to !== '/cookbook' || can('view_recipes')) &&
    (item.to !== '/reading' || (bootstrap?.device !== 'tv' && bootstrap?.me?.role !== 'guest')),
  );

  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    updateNavHints();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateNavHints);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [navItems.length, updateNavHints]);

  const unreadMessages = unread.data?.unread ?? 0;
  const pendingApprovals = bootstrap?.me ? 0 : 0;
  const rebranded = branding.appName !== PRODUCT_NAME;
  return (
    <nav className="sidebar" aria-label="Main">
      <div className="sidebar__nav-wrap">
        <div
          className="sidebar__nav"
          ref={navRef}
          tabIndex={0}
          aria-label="Main menu. Scroll or swipe for more pages."
          onScroll={updateNavHints}
        >
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) => `nav-item ${isActive ? 'nav-item--active' : ''}`}
              aria-label={item.label}
              data-focusable
            >
              <Icon name={item.icon} size={20} />
              <span className="nav-item__label">{item.label}</span>
              {item.to === '/chores' && pendingApprovals > 0 ? (
                <span className="nav-item__badge">{pendingApprovals}</span>
              ) : null}
              {item.to === '/messages' && unreadMessages > 0 ? (
                <span className="nav-item__badge" aria-label={`${unreadMessages} unread messages`}>{unreadMessages}</span>
              ) : null}
            </NavLink>
          ))}
        </div>
        <span className={`sidebar__scroll-hint sidebar__scroll-hint--left${navOverflow.start ? ' is-visible' : ''}`} aria-hidden="true">
          <Icon name="chevronLeft" size={15} />
        </span>
        <span className={`sidebar__scroll-hint sidebar__scroll-hint--right${navOverflow.end ? ' is-visible' : ''}`} aria-hidden="true">
          <Icon name="chevronRight" size={15} />
        </span>
      </div>
      <div className="sidebar__foot">
        <Icon name="shield" size={14} /> Your household database stays on your server. Optional connections share the data you authorize.
        <div className="sidebar__legal-links">
          <NavLink to="/help">Help</NavLink>
          <NavLink to="/about">About</NavLink>
          <NavLink to="/privacy">Privacy</NavLink>
          <NavLink to="/terms">Terms</NavLink>
        </div>
        {rebranded && branding.showAttribution ? <span className="sidebar__credit">Built on {PRODUCT_NAME}</span> : null}
      </div>
    </nav>
  );
}

export function Toasts() {
  const { toasts, dismissToast } = useApp();
  if (toasts.length === 0) return null;
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`toast ${toast.kind === 'error' ? 'toast--error' : ''}`}
          onClick={() => dismissToast(toast.id)}
        >
          {toast.message}
        </div>
      ))}
    </div>
  );
}

export function AppShell({ children, tv = false }: { children: React.ReactNode; tv?: boolean }) {
  useDeviceNotifications();
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <AppHeader tv={tv} />
      <div className="app-body">
        <Sidebar />
        <main className="app-main" id="main-content" tabIndex={-1}>
          <AlertBanner />
          {children}
        </main>
      </div>
    </div>
  );
}

export function TvHint({ onToggleKiosk }: { onToggleKiosk?: () => void }) {
  const { readOnly } = useApp();

  return (
    <div className="tv-hint">
      <span>
        <span className="kbd">◀</span>
        <span className="kbd">▲</span>
        <span className="kbd">▼</span>
        <span className="kbd">▶</span> Move
      </span>
      <span>
        <span className="kbd">OK</span> Select
      </span>
      <span>
        <span className="kbd">←</span> Back
      </span>
      {readOnly ? (
        <span className="tv-hint__readonly">
          <Icon name="lock" size={14} /> View only · edit from a phone
        </span>
      ) : null}
      {onToggleKiosk ? (
        <button type="button" className="btn btn--sm btn--ghost" onClick={onToggleKiosk} data-focusable>
          <Icon name="calendar" size={15} /> Kiosk mode
        </button>
      ) : null}
      {!isTvModeLocked() ? <button
        type="button"
        className="btn btn--sm btn--ghost"
        onClick={exitTvMode}
        style={{ marginLeft: 'auto' }}
        data-focusable
      >
        Exit TV mode
      </button> : null}
    </div>
  );
}

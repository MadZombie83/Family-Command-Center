import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isTvModeLocked, requestExitTvApp } from '../lib/tv-mode.js';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Icon, type IconName } from './Icon.js';
import { BrandMark, EmptyState, HeaderScene, Panel } from './ui.js';
import { useApp, useResource } from '../lib/store.js';
import { AlertBanner } from './AlertBanner.js';
import { useBranding } from '../lib/branding.js';
import { PRODUCT_NAME } from '../../../shared/branding.js';
import { longDate, todayIn } from '../lib/format.js';
import { useDeviceNotifications } from '../lib/device-notifications.js';
import { isModuleActive, isModuleAvailable, moduleDefinition, visibleNavigationModules, type ModuleId } from '../../../shared/modules.js';
import { viewerModuleTarget } from '../lib/modules.js';

export function ModuleGate({ moduleId, children }: { moduleId: ModuleId; children: React.ReactNode }) {
  const { settings, bootstrap, can } = useApp();
  const target = viewerModuleTarget(bootstrap);
  if (isModuleAvailable(settings, moduleId, target)) return <>{children}</>;
  const definition = moduleDefinition(moduleId);
  const householdActive = isModuleActive(settings, moduleId);
  const canManage = can('manage_household');
  return (
    <div className="page">
      <Panel
        title={`${definition.name} is turned off`}
        subtitle={householdActive ? 'Hidden for this profile or display' : 'Not active in this household'}
        icon={definition.icon as IconName}
        accent="amber"
      >
        <EmptyState
          icon="lock"
          title={householdActive ? `${definition.name} is hidden here` : `${definition.name} is off`}
          hint={
            householdActive
              ? `${definition.name} is hidden for this profile or display. Switch profile or ask a household manager to change its visibility in Settings → Modules.`
              : `${definition.name} is turned off for the household. Its settings and data are safe and come back when it is turned on in Settings → Modules.`
          }
        />
        <div className="row gap-8" style={{ marginTop: 12 }}>
          {canManage ? (
            <Link className="btn btn--primary" to="/settings?section=modules" data-focusable>
              <Icon name="dashboard" size={14} /> Open Modules
            </Link>
          ) : null}
          <Link className="btn" to="/" data-focusable>
            Go to Dashboard
          </Link>
        </div>
      </Panel>
    </div>
  );
}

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
  const { bootstrap, can, settings } = useApp();
  const { branding } = useBranding();
  const target = viewerModuleTarget(bootstrap);
  const moduleItems: { to: string; label: string; icon: IconName; logo?: string }[] = visibleNavigationModules(settings, target)
    .filter(({ module, nav }) => {
      if (module.permission && !can(module.permission)) return false;
      if (nav.excludeTv && bootstrap?.device === 'tv') return false;
      if (nav.excludeGuest && bootstrap?.me?.role === 'guest') return false;
      return true;
    })
    .map(({ module, nav }) => ({ to: nav.to, label: nav.label, icon: module.icon as IconName, logo: module.logo }));
  const navItems: { to: string; label: string; icon: IconName; logo?: string }[] = [
    { to: '/', label: 'Dashboard', icon: 'dashboard' },
    ...moduleItems,
    { to: '/settings', label: 'Settings', icon: 'settings' },
    { to: '/help', label: 'Help', icon: 'help' },
  ];
  const messagesVisible = navItems.some((item) => item.to === '/messages');
  const unread = useResource<{ unread: number }>(
    bootstrap?.me && messagesVisible ? '/api/messages/unread' : null,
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
              {item.logo ? (
                <img className="nav-item__logo" src={item.logo} alt="" draggable={false} />
              ) : (
                <Icon name={item.icon} size={20} />
              )}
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

function navLinkActive(to: string, pathname: string): boolean {
  if (to === '/') return pathname === '/';
  return pathname === to || pathname.startsWith(`${to}/`);
}

/**
 * Phone bottom navigation: the first five destinations stay one tap away and a
 * labelled More button opens the rest, with an active state on secondary pages.
 * Desktop keeps the full sidebar.
 */
export function MobileTabBar() {
  const { bootstrap, can, settings } = useApp();
  const location = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreDialogRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const closeMore = useCallback(() => {
    setMoreOpen(false);
    window.requestAnimationFrame(() => moreButtonRef.current?.focus());
  }, []);
  useEffect(() => {
    setMoreOpen(false);
  }, [location.pathname]);
  useEffect(() => {
    if (!moreOpen) return;
    moreDialogRef.current?.querySelector<HTMLElement>('button, a')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeMore();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [moreOpen, closeMore]);
  if (!bootstrap?.me) return null;
  const target = viewerModuleTarget(bootstrap);
  const moduleItems = visibleNavigationModules(settings, target)
    .filter(({ module, nav }) => {
      if (module.permission && !can(module.permission)) return false;
      if (nav.excludeTv && bootstrap?.device === 'tv') return false;
      if (nav.excludeGuest && bootstrap?.me?.role === 'guest') return false;
      return true;
    })
    .map(({ module, nav }) => ({ to: nav.to, label: nav.label, icon: module.icon as IconName, logo: module.logo }));
  const all: { to: string; label: string; icon: IconName; logo?: string }[] = [
    { to: '/', label: 'Home', icon: 'home' as IconName },
    ...moduleItems,
    { to: '/settings', label: 'Settings', icon: 'settings' as IconName },
    { to: '/help', label: 'Help', icon: 'help' as IconName },
  ];
  const primary = all.slice(0, 5);
  const secondary = all.slice(5);
  const primaryActive = primary.some((item) => navLinkActive(item.to, location.pathname));
  const moreActive = !primaryActive && secondary.some((item) => navLinkActive(item.to, location.pathname));
  return (
    <>
      <nav className="mobile-tabs" aria-label="Main">
        {primary.map((item) => {
          const active = navLinkActive(item.to, location.pathname);
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={`mobile-tabs__item${active ? ' is-active' : ''}`}
              aria-current={active ? 'page' : undefined}
              data-focusable
            >
              {item.logo ? <img className="nav-item__logo" src={item.logo} alt="" draggable={false} /> : <Icon name={item.icon} size={20} />}
              <span>{item.label}</span>
            </NavLink>
          );
        })}
        <button
          ref={moreButtonRef}
          type="button"
          className={`mobile-tabs__item mobile-tabs__more${moreActive ? ' is-active' : ''}${moreOpen ? ' is-open' : ''}`}
          onClick={() => setMoreOpen((open) => !open)}
          aria-expanded={moreOpen}
          aria-haspopup="dialog"
          aria-current={moreActive ? 'page' : undefined}
          data-focusable
        >
          <Icon name="list" size={20} />
          <span>More</span>
        </button>
      </nav>
      {moreOpen ? (
        <div className="mobile-more__backdrop" onClick={closeMore}>
          <div
            ref={moreDialogRef}
            className="mobile-more"
            role="dialog"
            aria-modal="true"
            aria-label="More destinations"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mobile-more__head">
              <strong>More</strong>
              <button type="button" className="btn btn--sm btn--ghost" onClick={closeMore} data-focusable>
                Close
              </button>
            </div>
            <div className="mobile-more__grid">
              {secondary.map((item) => {
                const active = navLinkActive(item.to, location.pathname);
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={`mobile-more__item${active ? ' is-active' : ''}`}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setMoreOpen(false)}
                    data-focusable
                  >
                    {item.logo ? <img className="nav-item__logo" src={item.logo} alt="" draggable={false} /> : <Icon name={item.icon} size={20} />}
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

export function AppShell({ children, tv = false }: { children: React.ReactNode; tv?: boolean }) {
  useDeviceNotifications();
  const shellRef = useRef<HTMLDivElement>(null);
  // A narrow TV header wraps onto extra rows. Keep the sticky sidebar and
  // scroll padding below the real header height instead of the default 70px.
  // The variable lives on <html> because scroll-padding-top is set there.
  useLayoutEffect(() => {
    const header = shellRef.current?.querySelector<HTMLElement>('.app-header');
    if (!header) return;
    const syncHeaderHeight = () => {
      const height = Math.ceil(header.getBoundingClientRect().height);
      if (height > 0) document.documentElement.style.setProperty('--header-h', `${height}px`);
    };
    syncHeaderHeight();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(syncHeaderHeight);
    if (observer) {
      observer.observe(header);
    } else {
      window.addEventListener('resize', syncHeaderHeight);
    }
    return () => {
      observer?.disconnect();
      if (!observer) window.removeEventListener('resize', syncHeaderHeight);
      document.documentElement.style.removeProperty('--header-h');
    };
  }, []);
  return (
    <div className="app-shell" ref={shellRef}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <AppHeader tv={tv} />
      <div className="app-body">
        <Sidebar />
        <main className="app-main" id="main-content" tabIndex={-1}>
          <AlertBanner />
          {children}
        </main>
      </div>
      <MobileTabBar />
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

import { createPortal } from 'react-dom';
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BrandGlyph } from './BrandArtwork.js';
import { Icon, type IconName } from './Icon.js';
import type { Profile } from '../../../shared/types.js';
import type { Branding } from '../../../shared/branding.js';

export type Accent = 'blue' | 'green' | 'purple' | 'amber' | 'teal' | 'pink';

/** A small, consistent link from a page to its Help Center topic. */
export function ContextHelp({
  topic,
  label,
  className = '',
}: {
  topic: string;
  label: string;
  className?: string;
}) {
  return (
    <Link
      to={`/help#${topic}`}
      className={`context-help ${className}`.trim()}
      aria-label={`Open Help for ${label}`}
      title={`Open Help: ${label}`}
      data-focusable
    >
      <Icon name="help" size={18} />
    </Link>
  );
}

/** The installation's mark: an uploaded logo, or the shipped house icon. */
export function BrandMark({
  branding,
  size,
  className = '',
}: {
  branding: Branding;
  /** Omit to use the stylesheet's size, including its responsive rules. */
  size?: number;
  className?: string;
}) {
  const dimensions =
    size === undefined ? undefined : { width: size, height: size, borderRadius: Math.round(size * 0.29) };
  if (!branding.logo) return <BrandGlyph size={size} radius={size === undefined ? undefined : Math.round(size * 0.29)} className={className} />;
  return (
    <span className={`brand__mark brand__mark--image ${className}`.trim()} style={dimensions}>
      <img src={branding.logo} alt="" />
    </span>
  );
}

export function Panel({
  title,
  subtitle,
  icon,
  mark,
  accent = 'blue',
  action,
  children,
  scroll,
  tall,
  flush,
  foot,
  className = '',
  style,
}: {
  title: string;
  subtitle?: string;
  icon: IconName;
  /** A custom mark, such as a connected library's logo, in the corner slot. */
  mark?: ReactNode;
  accent?: Accent;
  action?: ReactNode;
  children: ReactNode;
  scroll?: boolean;
  tall?: boolean;
  flush?: boolean;
  foot?: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <section className={`panel panel--${accent} ${className}`} style={style}>
      <header className="panel__head">
        <span className="panel__icon">
          {mark ?? <Icon name={icon} size={17} />}
        </span>
        <div className="panel__titles">
          <h2 className="panel__title">{title}</h2>
          {subtitle ? <div className="panel__sub">{subtitle}</div> : null}
        </div>
        {action ? <div className="panel__action">{action}</div> : null}
      </header>
      <div
        className={`panel__body ${scroll ? (tall ? 'panel__scroll panel__scroll--tall' : 'panel__scroll') : ''} ${
          flush ? 'panel__body--flush' : ''
        }`}
      >
        {children}
      </div>
      {foot ? <div className="panel__foot">{foot}</div> : null}
    </section>
  );
}

export function Stat({
  icon,
  label,
  value,
  sub,
  accent = 'blue',
  progress,
}: {
  icon: IconName;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  accent?: Accent;
  progress?: number;
}) {
  return (
    <div className={`stat stat--${accent}`}>
      <span className="stat__icon">
        <Icon name={icon} size={19} />
      </span>
      <div className="stat__body">
        <div className="stat__label">{label}</div>
        <div className="stat__value">{value}</div>
        {progress != null ? (
          <div className="progress" style={{ marginTop: 5 }}>
            <div className="progress__fill" style={{ width: `${Math.min(100, Math.max(0, progress))}%` }} />
          </div>
        ) : (
          sub != null && <div className="stat__sub">{sub}</div>
        )}
      </div>
    </div>
  );
}

export function Page({
  title,
  subtitle,
  icon,
  actions,
  help,
  helpLabel,
  children,
}: {
  title: string;
  subtitle?: string;
  icon: IconName;
  actions?: ReactNode;
  help?: string;
  helpLabel?: string;
  children?: ReactNode;
}) {
  return (
    <div className="page">
      <div className="page-head">
        <span className="page-head__icon">
          <Icon name={icon} size={21} />
        </span>
        <div>
          <h1 className="page-head__title">{title}</h1>
          {subtitle ? <div className="page-head__sub">{subtitle}</div> : null}
        </div>
        <div className="spacer" />
        {actions}
        {help ? <ContextHelp topic={help} label={helpLabel ?? title} /> : null}
      </div>
      {children}
    </div>
  );
}

export function Modal({
  open,
  title,
  icon,
  onClose,
  children,
  footer,
  wide,
}: {
  open: boolean;
  title: string;
  icon?: IconName;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Capture the opener during render: an autoFocus field can claim focus during
  // commit, before effects run, which would otherwise make Close return nowhere.
  if (open && !wasOpen.current) {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  wasOpen.current = open;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      // 10009 is the Samsung remote's Back key; Escape covers keyboards.
      if (event.key === 'Escape' || event.key === 'GoBack' || event.keyCode === 10009) {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', onKey);
    // A dialog may name its default control; otherwise the first field or
    // control takes the remote, as before.
    const first =
      ref.current?.querySelector<HTMLElement>('[data-focus-default]') ??
      ref.current?.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea') ??
      ref.current?.querySelector<HTMLElement>('button[data-focusable], [data-focusable]');
    // Only when the dialog opens. A controlled field must never lose focus just
    // because its parent re-rendered after a keystroke.
    const focusTimer = window.setTimeout(() => first?.focus(), 30);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Return the remote to the control that opened the dialog.
  useEffect(() => {
    if (open) return;
    openerRef.current?.focus();
    openerRef.current = null;
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={ref}
        style={wide ? { width: 'min(920px, 100%)' } : undefined}
      >
        <header className="modal__head">
          {icon ? (
            <span className="panel__icon">
              <Icon name={icon} size={17} />
            </span>
          ) : null}
          <h2 className="modal__title">{title}</h2>
          <div className="spacer" />
          <button className="btn btn--icon btn--ghost" onClick={onClose} aria-label="Close" data-focusable>
            <Icon name="x" size={17} />
          </button>
        </header>
        <div className="modal__body">{children}</div>
        {footer ? <footer className="modal__foot">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}

export function Field({
  label,
  hint,
  children,
  full,
  labelId,
  hintId,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  full?: boolean;
  /** Lets an input use the label text without also swallowing the hint. */
  labelId?: string;
  hintId?: string;
}) {
  return (
    <label className={`field ${full ? 'form-grid--full' : ''}`}>
      <span id={labelId} className="field__label">{label}</span>
      {children}
      {hint ? <span id={hintId} className="field__hint">{hint}</span> : null}
    </label>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`switch ${checked ? 'switch--on' : ''}`}
      onClick={() => onChange(!checked)}
      data-focusable
    />
  );
}

export function Avatar({
  profile,
  name,
  color,
  avatar,
  size = 'md',
}: {
  profile?: Pick<Profile, 'displayName' | 'avatar' | 'color'> | null;
  name?: string;
  color?: string;
  avatar?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const displayName = profile?.displayName ?? name ?? '';
  const ring = profile?.color ?? color ?? '#3b82f6';
  const glyph = profile?.avatar ?? avatar ?? displayName.slice(0, 1).toUpperCase();
  const cls = size === 'md' ? 'avatar' : `avatar avatar--${size}`;
  return (
    <span className={cls} style={{ ['--ring' as string]: ring, background: `${ring}22` }} title={displayName}>
      <span aria-hidden="true">{glyph}</span>
      <span className="sr-only">{displayName}</span>
    </span>
  );
}

export function AvatarStack({ ids, profiles }: { ids: string[]; profiles: Profile[] }) {
  const people = ids
    .map((id) => profiles.find((p) => p.id === id))
    .filter((p): p is Profile => Boolean(p))
    .slice(0, 4);
  return (
    <span className="avatar-stack">
      {people.map((profile) => (
        <Avatar key={profile.id} profile={profile} size="sm" />
      ))}
    </span>
  );
}

export function Pill({ kind, children }: { kind: 'done' | 'todo' | 'progress' | 'approval' | 'overdue' | 'info' | 'muted'; children: ReactNode }) {
  return <span className={`pill pill--${kind}`}>{children}</span>;
}

export function EmptyState({ icon, title, hint }: { icon: IconName; title: string; hint?: string }) {
  return (
    <div className="empty">
      <span className="empty__icon">
        <Icon name={icon} size={26} />
      </span>
      <strong style={{ color: 'var(--text-2)' }}>{title}</strong>
      {hint ? <span>{hint}</span> : null}
    </div>
  );
}

export function Progress({ value, bar }: { value: number; bar?: string }) {
  return (
    <div className="progress">
      <div className="progress__fill" style={{ width: `${Math.min(100, Math.max(0, value))}%`, ...(bar ? { ['--bar' as string]: bar } : {}) }} />
    </div>
  );
}

export function Tabs<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (next: T) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {options.map((option) => (
        <button
          key={option.value}
          role="tab"
          aria-selected={value === option.value}
          className={`tab ${value === option.value ? 'tab--active' : ''}`}
          onClick={() => onChange(option.value)}
          data-focusable
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Decorative dusk-mountain scene used behind the header, matching the mockups. */
export function HeaderScene() {
  return (
    <div className="header__scene" aria-hidden="true">
      <svg viewBox="0 0 600 70" preserveAspectRatio="none">
        <defs>
          <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--bg-2)" stopOpacity="0.9" />
            <stop offset="55%" stopColor="var(--panel-1)" stopOpacity="0.65" />
            <stop offset="100%" stopColor="var(--bg-0)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="m1" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent-2)" stopOpacity="0.32" />
            <stop offset="100%" stopColor="var(--bg-0)" stopOpacity="0.15" />
          </linearGradient>
          <linearGradient id="m2" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--line)" stopOpacity="0.65" />
            <stop offset="100%" stopColor="var(--bg-0)" stopOpacity="0.15" />
          </linearGradient>
          <radialGradient id="glow" cx="50%" cy="80%" r="60%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.35" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="600" height="70" fill="url(#sky)" />
        <ellipse cx="230" cy="52" rx="110" ry="26" fill="url(#glow)" />
        <path d="M0 66 L70 38 L120 55 L175 26 L235 58 L300 34 L360 60 L420 30 L480 56 L540 36 L600 62 L600 70 L0 70 Z" fill="url(#m1)" />
        <path d="M0 70 L55 50 L110 64 L165 44 L225 66 L290 48 L350 68 L415 46 L470 65 L535 48 L600 68 L600 70 Z" fill="url(#m2)" />
      </svg>
    </div>
  );
}

/** Small illustrated card art for trips. */
export function TripArt({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 240 160" className={className} aria-hidden="true" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="tsky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--panel-1)" />
          <stop offset="60%" stopColor="var(--bg-2)" />
          <stop offset="100%" stopColor="var(--bg-0)" />
        </linearGradient>
      </defs>
      <rect width="240" height="160" fill="url(#tsky)" />
      <circle cx="176" cy="40" r="16" fill="var(--accent-2)" opacity="0.55" />
      <path d="M0 104 L48 62 L92 100 L130 58 L186 104 L220 76 L240 96 L240 160 L0 160 Z" fill="var(--bg-2)" />
      <path d="M0 120 L40 96 L86 122 L134 92 L180 122 L216 100 L240 116 L240 160 L0 160 Z" fill="var(--bg-3)" />
      <path d="M74 150 L104 104 L134 150 Z" fill="var(--text-2)" opacity="0.92" />
      <path d="M104 104 L104 150" stroke="var(--muted-2)" strokeWidth="1.4" />
      <path d="M150 150 L172 118 L194 150 Z" fill="var(--muted)" opacity="0.8" />
      <ellipse cx="120" cy="154" rx="96" ry="9" fill="var(--accent-deep)" opacity="0.7" />
      <circle cx="40" cy="128" r="3" fill="var(--accent)" />
      <circle cx="48" cy="136" r="2" fill="var(--accent)" opacity="0.7" />
    </svg>
  );
}

// Local-only bug report helpers for Family Command Center.
//
// Everything here runs in the browser and uses an allowlist: only the fields
// below are read. Household data, profile names, invite or pairing codes,
// tokens, server URLs, file paths and browser storage are never touched.
// Nothing is sent anywhere until the person chooses an action in the dialog.

export const APP_NAME = 'Family Command Center';
export const APP_SLUG = 'family-command-center';
export const GITHUB_ISSUE_BASE = 'https://github.com/MadZombie83/Family-Command-Center/issues/new';
export const MAX_ISSUE_BODY = 6000;
export const MAX_ERRORS = 5;
export const MAX_ERROR_LENGTH = 200;
export const MAX_NOTES_LENGTH = 4000;
export const TRUNCATION_NOTE =
  '\n\n[The report was shortened to fit in the GitHub link. Use "Copy report" for the full text.]';

export type ReportContext = 'web' | 'pwa' | 'tv';

export interface BugReportEnvironment {
  context: ReportContext;
  userAgent: string;
  platform: string;
  language: string;
  online: boolean;
  standalone: boolean;
  screen: string;
  viewport: string;
  pixelRatio: number;
  view: string;
}

/** Raw, optional readings from the browser. Tests can pass a small fake. */
export interface EnvironmentSource {
  userAgent?: string;
  platform?: string;
  language?: string;
  onLine?: boolean;
  standalone?: boolean;
  screenWidth?: number;
  screenHeight?: number;
  viewportWidth?: number;
  viewportHeight?: number;
  pixelRatio?: number;
  path?: string;
  mode?: string;
}

export interface BugReportData {
  version: string;
  environment: BugReportEnvironment;
  errors?: string[];
  notes?: string;
  time?: Date | string;
}

export interface IssueLink {
  title: string;
  body: string;
  base?: string;
  maxBody?: number;
}

interface BrowserGlobals {
  window?: {
    screen?: { width?: number; height?: number };
    innerWidth?: number;
    innerHeight?: number;
    devicePixelRatio?: number;
    location?: { pathname?: string };
    matchMedia?: (query: string) => { matches?: boolean } | null;
  };
  navigator?: {
    userAgent?: string;
    platform?: string;
    language?: string;
    onLine?: boolean;
    standalone?: boolean;
  };
  document?: { documentElement?: { dataset?: Record<string, string | undefined> } };
}

export interface ErrorLog {
  add(message: unknown): void;
  list(): string[];
  clear(): void;
}

export interface EventTargetLike {
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

/**
 * Remove common private strings from free text: e-mail addresses, URLs, IP
 * addresses, absolute file paths and long token-like or hex strings.
 */
export function redactSensitive(value: unknown): string {
  return String(value ?? '')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, '[redacted-url]')
    .replace(/\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi, '[redacted-email]')
    .replace(/(?<![\w/.-])(?:\d{1,3}\.){3}\d{1,3}(?!\w|\.\d)/g, '[redacted-ip]')
    .replace(
      /(?<![:.\w])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,7}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?|::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?)(?![\w:])/gi,
      '[redacted-ip]',
    )
    .replace(/\b[a-z]:\\[^\s"'<>]+/gi, '[redacted-path]')
    .replace(/\\\\[^\s"'<>]+/g, '[redacted-path]')
    .replace(/(^|[\s("'`=])\/(?:[^\s/"'`<>]+\/)+[^\s"'`<>]*/g, '$1[redacted-path]')
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, '[redacted-token]')
    .replace(/\b[0-9a-f]{16,}\b/gi, '[redacted-token]');
}

/**
 * Keep only the shape of the current route: fixed path words stay, parameters
 * (including invite or frame-upload tokens) become ":id". Query strings and
 * hashes are dropped.
 */
const STATIC_ROUTE_SEGMENTS = new Set([
  'calendar',
  'chores',
  'groceries',
  'cookbook',
  'bills',
  'trips',
  'reading',
  'frame',
  'messages',
  'alerts',
  'settings',
  'network',
  'help',
  'about',
  'privacy',
  'terms',
  'invite',
  'frame-upload',
]);

export function safeViewPath(path: unknown): string {
  const pathname = String(path ?? '').split(/[?#]/)[0] || '/';
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length === 0) return '/';
  const safe: string[] = [];
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (index < 3 && STATIC_ROUTE_SEGMENTS.has(segment)) safe.push(segment);
    else safe.push(':id');
  }
  return `/${safe.join('/')}`;
}

function positiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

function dimension(width: unknown, height: unknown): string {
  const w = positiveNumber(width);
  const h = positiveNumber(height);
  return w && h ? `${w}x${h}` : 'unknown';
}

function readBrowserEnvironment(): EnvironmentSource {
  const globals = globalThis as unknown as BrowserGlobals;
  const nav = globals.navigator;
  const win = globals.window;
  const doc = globals.document;
  let standalone = nav?.standalone === true;
  if (!standalone && win?.matchMedia) {
    try {
      standalone = Boolean(win.matchMedia('(display-mode: standalone)')?.matches);
    } catch {
      standalone = false;
    }
  }
  return {
    userAgent: nav?.userAgent,
    platform: nav?.platform,
    language: nav?.language,
    onLine: nav?.onLine,
    standalone,
    screenWidth: win?.screen?.width,
    screenHeight: win?.screen?.height,
    viewportWidth: win?.innerWidth,
    viewportHeight: win?.innerHeight,
    pixelRatio: win?.devicePixelRatio,
    path: win?.location?.pathname,
    mode: doc?.documentElement?.dataset?.mode,
  };
}

/** Turn raw readings into the small allowlisted set shown in the dialog. */
export function collectEnvironment(source: EnvironmentSource = readBrowserEnvironment()): BugReportEnvironment {
  const standalone = source.standalone === true;
  const context: ReportContext = source.mode === 'tv' ? 'tv' : standalone ? 'pwa' : 'web';
  const ratio = positiveNumber(source.pixelRatio);
  return {
    context,
    userAgent: truncate(redactSensitive(source.userAgent ?? 'unknown').replace(/\s+/g, ' ').trim(), 200) || 'unknown',
    platform: truncate(redactSensitive(source.platform ?? 'unknown').replace(/\s+/g, ' ').trim(), 80) || 'unknown',
    language: truncate(redactSensitive(source.language ?? 'unknown').trim(), 20) || 'unknown',
    online: source.onLine !== false,
    standalone,
    screen: dimension(source.screenWidth, source.screenHeight),
    viewport: dimension(source.viewportWidth, source.viewportHeight),
    pixelRatio: ratio ?? 1,
    view: safeViewPath(source.path),
  };
}

/** A small ring of recent error messages. Messages are redacted on entry. */
export function createErrorLog(limit = MAX_ERRORS): ErrorLog {
  const messages: string[] = [];
  const cap = Math.max(1, limit);
  return {
    add(message: unknown) {
      const text = truncate(redactSensitive(message).replace(/\s+/g, ' ').trim(), MAX_ERROR_LENGTH);
      if (!text) return;
      messages.push(text);
      while (messages.length > cap) messages.shift();
    },
    list() {
      return [...messages];
    },
    clear() {
      messages.length = 0;
    },
  };
}

/** Shared app error ring; the dialog reads a copy when it opens. */
export const recentErrors = createErrorLog();

function errorMessage(value: unknown): string {
  if (value instanceof Error) return value.message;
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'message' in value) return String((value as { message: unknown }).message);
  return 'Unknown error';
}

/** Remember the message (not stack or files) of uncaught errors while the app runs. */
export function installErrorCapture(target: EventTargetLike | undefined = defaultTarget(), log: ErrorLog = recentErrors): () => void {
  if (!target) return () => undefined;
  const onError = (event: unknown) => {
    const data = event as { message?: unknown; error?: unknown } | null;
    log.add(data?.message ?? errorMessage(data?.error));
  };
  const onRejection = (event: unknown) => {
    const data = event as { reason?: unknown } | null;
    log.add(data?.reason === undefined ? 'Unhandled promise rejection' : errorMessage(data.reason));
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}

function defaultTarget(): EventTargetLike | undefined {
  const globals = globalThis as unknown as { window?: EventTargetLike };
  return globals.window && typeof globals.window.addEventListener === 'function' ? globals.window : undefined;
}

function isoTime(time: Date | string | undefined): string {
  const date = time instanceof Date ? time : time ? new Date(time) : new Date();
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

/** The automatically collected part of the report, exactly as previewed. */
export function formatDiagnostics(data: Pick<BugReportData, 'version' | 'environment' | 'errors' | 'time'>): string {
  const env = data.environment;
  const errors = (data.errors ?? [])
    .map((item) => truncate(redactSensitive(item).replace(/\s+/g, ' ').trim(), MAX_ERROR_LENGTH))
    .filter(Boolean)
    .slice(-MAX_ERRORS);
  const lines = [
    `${APP_NAME} bug report`,
    `Version: ${truncate(data.version || 'unknown', 40)}`,
    `Time (UTC): ${isoTime(data.time)}`,
    `Context: ${env.context}`,
    `Current view: ${env.view}`,
    `User agent: ${env.userAgent}`,
    `Platform: ${env.platform}`,
    `Language: ${env.language}`,
    `Online: ${env.online ? 'yes' : 'no'}`,
    `Standalone: ${env.standalone ? 'yes' : 'no'}`,
    `Screen: ${env.screen}`,
    `Viewport: ${env.viewport}`,
    `Device pixel ratio: ${env.pixelRatio}`,
    'Recent errors:',
    ...(errors.length ? errors.map((item) => `- ${item}`) : ['(none)']),
  ];
  return lines.join('\n');
}

/** Full report that is copied, downloaded or used to prefill the issue. */
export function formatBugReport(data: BugReportData): string {
  const notes = truncate(String(data.notes ?? '').trim(), MAX_NOTES_LENGTH);
  return [
    formatDiagnostics(data),
    '',
    'What happened (added by the user):',
    notes || '(not provided)',
    '',
    'Collected on this device only. Nothing was sent automatically.',
  ].join('\n');
}

/** Short, safe issue title from the first line the user typed. */
export function defaultIssueTitle(notes: string): string {
  const firstLine = String(notes ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  const cleaned = firstLine ? redactSensitive(firstLine).replace(/\s+/g, ' ').trim() : '';
  return `[Bug] ${truncate(cleaned, 70) || 'Bug report'}`;
}

/** GitHub "new issue" link with an encoded title and a bounded body. */
export function buildIssueUrl(input: IssueLink): string {
  const base = input.base ?? GITHUB_ISSUE_BASE;
  const maxBody = Math.max(200, input.maxBody ?? MAX_ISSUE_BODY);
  const original = String(input.body ?? '');
  const body =
    original.length > maxBody ? `${original.slice(0, maxBody - TRUNCATION_NOTE.length)}${TRUNCATION_NOTE}` : original;
  const title = truncate(redactSensitive(input.title || '[Bug] Bug report').replace(/\s+/g, ' ').trim(), 120);
  return `${base}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

export function reportFileName(version: string, time: Date = new Date()): string {
  const safeVersion = String(version || 'unknown').replace(/[^0-9A-Za-z._-]/g, '-').slice(0, 32) || 'unknown';
  const stamp = isoTime(time).replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return `bug-report-${APP_SLUG}-${safeVersion}-${stamp}.txt`;
}

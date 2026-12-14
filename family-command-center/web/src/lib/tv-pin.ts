import { useEffect, useRef } from 'react';
import type { TvPinInputMode } from '../../../shared/frame.js';

/**
 * A small, testable layer for TV PIN entry.
 *
 * Two rules matter more than the code:
 *  - A physical number key only appends to the secret. It never focuses, moves,
 *    highlights or announces a keypad key.
 *  - A native TV key event and a browser keydown for the same press must not
 *    count twice. Repeated keys and a second event in the same instant are
 *    swallowed.
 *
 * Nothing in this file logs a digit. The caller renders only a dot count.
 */

export interface TvPinKeyEvent {
  key?: string;
  keyCode?: number;
  repeat?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  target?: EventTarget | null;
  timeStamp?: number;
  preventDefault?: () => void;
  stopPropagation?: () => void;
  stopImmediatePropagation?: () => void;
}

export interface TvPinHandlerOptions {
  /** 'keypad' ignores all physical digits, including keyCodes. */
  mode: TvPinInputMode;
  onDigit: (digit: string) => void;
  onBackspace?: () => void;
  onEscape?: () => void;
  /** Tests and unusual shells can override where typing is allowed. */
  isTextEntry?: (event: TvPinKeyEvent) => boolean;
  now?: () => number;
  /** The same digit inside this window is one press, not two. */
  duplicateWindowMs?: number;
}

const isTextElement = (node: unknown): boolean => {
  if (!node || typeof node !== 'object') return false;
  const element = node as { tagName?: unknown; isContentEditable?: unknown };
  if (typeof element.tagName === 'string' && /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName)) return true;
  return element.isContentEditable === true;
};

const defaultIsTextEntry = (event: TvPinKeyEvent): boolean => {
  if (isTextElement(event.target)) return true;
  // Kept free of the DOM lib so the privacy helper also compiles in the server
  // test project, which has no document type.
  const doc = (globalThis as unknown as { document?: { activeElement?: unknown } }).document;
  return isTextElement(doc?.activeElement);
};

/** Digits from either the key name or the legacy keyCode a TV shell sends. */
export function tvPinDigit(event: Pick<TvPinKeyEvent, 'key' | 'keyCode'>): string | null {
  if (typeof event.key === 'string' && /^[0-9]$/.test(event.key)) return event.key;
  if (typeof event.keyCode !== 'number') return null;
  if (event.keyCode >= 48 && event.keyCode <= 57) return String(event.keyCode - 48);
  if (event.keyCode >= 96 && event.keyCode <= 105) return String(event.keyCode - 96);
  return null;
}

function consume(event: TvPinKeyEvent): void {
  event.preventDefault?.();
  event.stopPropagation?.();
  event.stopImmediatePropagation?.();
}

/**
 * Build one key handler. Kept outside React so the privacy rules can be tested
 * without a browser, and so a re-render cannot attach a second listener.
 */
export function createTvPinKeyHandler(options: TvPinHandlerOptions): (event: TvPinKeyEvent) => boolean {
  const isTextEntry = options.isTextEntry ?? defaultIsTextEntry;
  const now = options.now ?? (() => Date.now());
  const windowMs = options.duplicateWindowMs ?? 55;
  let lastDigit = '';
  let lastAt = -Infinity;

  return (event) => {
    if (options.mode === 'keypad') return false;
    if (event.altKey || event.ctrlKey || event.metaKey) return false;
    if (isTextEntry(event)) return false;

    const digit = tvPinDigit(event);
    if (digit) {
      // A held remote key is one press. The native + browser duplicate arrives
      // at almost the same timestamp, so neither may append twice.
      if (event.repeat) {
        consume(event);
        return true;
      }
      const stamp = typeof event.timeStamp === 'number' && Number.isFinite(event.timeStamp)
        ? event.timeStamp
        : now();
      if (digit === lastDigit && stamp - lastAt < windowMs) {
        consume(event);
        return true;
      }
      lastDigit = digit;
      lastAt = stamp;
      consume(event);
      options.onDigit(digit);
      return true;
    }

    if (event.key === 'Backspace' || event.keyCode === 8) {
      consume(event);
      options.onBackspace?.();
      return true;
    }

    if (event.key === 'Escape' && options.onEscape) {
      consume(event);
      options.onEscape();
      return true;
    }
    return false;
  };
}

/**
 * Attach the physical-number handler. It is capture-phase and stops at the
 * window, so no app shortcut or keypad focus handler also acts on the digit.
 * In 'keypad' mode it does not attach at all: those digits belong to nothing.
 */
export function useTvPinInput(options: {
  enabled: boolean;
  mode: TvPinInputMode;
  onDigit: (digit: string) => void;
  onBackspace?: () => void;
  onEscape?: () => void;
}): void {
  const live = useRef(options);
  live.current = options;

  useEffect(() => {
    if (!options.enabled || options.mode === 'keypad') return;
    const handler = createTvPinKeyHandler({
      mode: options.mode,
      onDigit: (digit) => live.current.onDigit(digit),
      onBackspace: () => live.current.onBackspace?.(),
      onEscape: () => live.current.onEscape?.(),
    });
    const win = (globalThis as unknown as {
      window?: {
        addEventListener: (type: string, listener: (event: TvPinKeyEvent) => void, capture?: boolean) => void;
        removeEventListener: (type: string, listener: (event: TvPinKeyEvent) => void, capture?: boolean) => void;
      };
    }).window;
    if (!win) return;
    const listener = (event: TvPinKeyEvent) => {
      handler(event);
    };
    win.addEventListener('keydown', listener, true);
    return () => win.removeEventListener('keydown', listener, true);
  }, [options.enabled, options.mode]);
}

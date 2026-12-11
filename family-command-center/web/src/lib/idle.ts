import { useEffect, useRef, useState } from 'react';

/**
 * Decorative scenes wait for the display to be left alone.
 *
 * A minute with no deliberate input is the same inactivity window the kiosk
 * already uses before it treats a screen as unattended, so a household reading,
 * tapping or scrolling the dashboard never has a witch or a sleigh appear under
 * its hand. Pointer movement on its own is not input: a nudged mouse is not
 * somebody using the screen.
 */
export const IDLE_WINDOW_MS = 60_000;

/** Deliberate input, shared with the kiosk's own inactivity protection. */
export const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

/**
 * Tracks whether the screen has been idle for `idleMs`. Returning to the tab
 * counts as activity, so a phone that was put down does not start decorating
 * the moment its owner looks at it again.
 */
export function useIdle(idleMs = IDLE_WINDOW_MS): boolean {
  const [idle, setIdle] = useState(false);
  const lastActivity = useRef(Date.now());

  useEffect(() => {
    const active = () => {
      lastActivity.current = Date.now();
      setIdle(false);
    };
    const becameVisible = () => {
      if (!document.hidden) active();
    };
    for (const event of ACTIVITY_EVENTS) window.addEventListener(event, active, true);
    document.addEventListener('visibilitychange', becameVisible);
    const timer = window.setInterval(
      () => setIdle(Date.now() - lastActivity.current >= idleMs),
      1_000,
    );
    return () => {
      for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, active, true);
      document.removeEventListener('visibilitychange', becameVisible);
      window.clearInterval(timer);
    };
  }, [idleMs]);

  return idle;
}

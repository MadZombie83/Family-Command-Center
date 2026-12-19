import { useEffect } from 'react';

/**
 * Remote-control navigation for TV mode. Focus moves spatially to the nearest
 * element in the pressed direction, so panels, lists and dialogs can sit in any
 * layout without hard-coded navigation paths. Works with a keyboard too.
 */
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[data-focusable]:not([disabled])',
  'summary',
  '[tabindex="0"]',
].join(',');

function candidates(): HTMLElement[] {
  // While a dialog is open, movement stays inside it: no focus escapes behind
  // the backdrop, which is the classic remote-control trap.
  const backdrops = document.querySelectorAll<HTMLElement>('.modal-backdrop');
  const scope: ParentNode = backdrops.length > 0 ? backdrops[backdrops.length - 1] : document;
  const list = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el instanceof HTMLAnchorElement && el.origin !== window.location.origin) return false;
    if (el.hasAttribute('data-focus-skip') || el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    const style = window.getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
    return true; // Off-screen controls must remain reachable; focus scrolls them into view.
  });
  // A wrapper that merely holds other focusables (the scrollable navigation
  // column, a panel) is not a control: focusing it puts the ring around the
  // whole column and makes Down from the page content land back in the sidebar.
  const keep = new Set(list);
  return list.filter((el) =>
    !Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).some((child) => keep.has(child)));
}

export function focusFirst(): void {
  const list = candidates();
  if (list.length === 0) return;
  // Elements scrolled above the viewport (a skip link, for instance) come first
  // in the DOM but are invisible on a television, so prefer what is on screen.
  const onScreen = list.filter((el) => {
    const rect = el.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
  });
  const pool = onScreen.length > 0 ? onScreen : list;
  const preferred = pool.find((el) => el.hasAttribute('data-focus-default'))
    ?? pool.find((el) => el.classList.contains('nav-item--active'))
    ?? pool[0];
  preferred?.focus();
}

export function useSpatialNavigation(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;

    const move = (direction: 'up' | 'down' | 'left' | 'right') => {
      const list = candidates();
      if (list.length === 0) return;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!active || !list.includes(active)) {
        list[0].focus();
        return;
      }
      const source = active.getBoundingClientRect();
      const sx = source.left + source.width / 2;
      const sy = source.top + source.height / 2;
      let best: { el: HTMLElement; score: number } | null = null;

      for (const el of list) {
        if (el === active) continue;
        const rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = cx - sx;
        const dy = cy - sy;
        let primary = 0;
        let secondary = 0;
        if (direction === 'left') {
          primary = -dx;
          secondary = Math.abs(dy);
        } else if (direction === 'right') {
          primary = dx;
          secondary = Math.abs(dy);
        } else if (direction === 'up') {
          primary = -dy;
          secondary = Math.abs(dx);
        } else {
          primary = dy;
          secondary = Math.abs(dx);
        }
        if (primary <= 8) continue;
        // Prefer elements roughly in line with the movement, then the closest.
        const inBeam = direction === 'up' || direction === 'down'
          ? rect.right > source.left + 4 && rect.left < source.right - 4
          : rect.bottom > source.top + 4 && rect.top < source.bottom - 4;
        const score = primary + secondary * 2.2 + (inBeam ? 0 : 4000);
        if (!best || score < best.score) best = { el, score };
      }
      best?.el.focus();
      best?.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };

    let lastMove = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const key = event.key && event.key !== 'Unidentified' ? event.key : ({13:'Enter',37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown',10009:'GoBack',403:'ColorF0Red',406:'ColorF3Blue'} as Record<number,string>)[event.keyCode] ?? event.key;
      if (event.repeat && Date.now() - lastMove < 90) { event.preventDefault(); return; }
      lastMove = Date.now();
      const active = document.activeElement as HTMLElement | null;
      const editing =
        active &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') &&
        (active as HTMLInputElement).type !== 'checkbox';

      // A dropdown has no native remote behaviour: Up/Down used to move focus
      // away from it, so a television could not work the cookbook's category,
      // time and sort filters at all. Left/Right now steps through the options
      // (a spinner a remote can reach), and Up/Down keeps moving through the
      // page, so the control is never a keyboard trap. At either end of the
      // list Left/Right falls through to spatial movement as well.
      if (active?.tagName === 'SELECT' && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        const select = active as HTMLSelectElement;
        const next = select.selectedIndex + (key === 'ArrowRight' ? 1 : -1);
        if (next >= 0 && next < select.options.length) {
          event.preventDefault();
          select.selectedIndex = next;
          select.dispatchEvent(new Event('change', { bubbles: true }));
          return;
        }
      }

      if (key === 'ArrowLeft' && !editing) {
        event.preventDefault();
        move('left');
      } else if (key === 'ArrowRight' && !editing) {
        event.preventDefault();
        move('right');
      } else if (key === 'ArrowUp') {
        // Up/Down leave a text field so a remote can reach the dialog actions;
        // Left/Right still move the caret while editing.
        event.preventDefault();
        move('up');
      } else if (key === 'ArrowDown') {
        event.preventDefault();
        move('down');
      } else if (key === 'Enter') {
        if (!active || active === document.body) {
          event.preventDefault();
          focusFirst();
        } else if (active.matches('select')) {
          // OK opens the option list where the engine supports it. Tizen's older
          // Chromium has no showPicker, so there OK steps to the next option
          // (wrapping) and fires change — the same result a remote can see.
          event.preventDefault();
          const select = active as HTMLSelectElement & { showPicker?: () => void };
          if (typeof select.showPicker === 'function') {
            try { select.showPicker(); return; } catch { /* fall back to stepping */ }
          }
          if (select.options.length > 0) {
            select.selectedIndex = (select.selectedIndex + 1) % select.options.length;
            select.dispatchEvent(new Event('change', { bubbles: true }));
          }
        } else if (active.matches('button, a[href], summary, input[type="checkbox"]')) {
          event.preventDefault();
          active.click();
        }
      } else if (key === 'Escape' || key === 'GoBack' || event.keyCode === 10009) {
        // 10009 is the Samsung remote's Back key; dialogs close themselves.
        if (document.querySelector('.modal-backdrop')) return;
        event.preventDefault();
        // An open kiosk recipe/detail view takes Back before the TV shell does.
        const claimed = new CustomEvent('fcc:kiosk-back', { cancelable: true });
        window.dispatchEvent(claimed);
        if (claimed.defaultPrevented) return;
        window.dispatchEvent(new Event('fcc:tv-back'));
      } else if (key === 'ColorF0Red' || event.keyCode === 403) {
        event.preventDefault(); window.dispatchEvent(new Event('fcc:tv-home'));
      } else if (key === 'ColorF3Blue' || event.keyCode === 406) {
        event.preventDefault(); window.dispatchEvent(new Event('fcc:tv-profiles'));
      }
    };

    document.addEventListener('keydown', onKeyDown);
    document.documentElement.classList.add('tv-mode');

    // Browser/remote Back returns to the previous route with no focused element;
    // put the remote back on that section in the sidebar once it has rendered.
    const onPopState = () => {
      window.setTimeout(() => {
        if (document.querySelector('.modal-backdrop')) return;
        document.querySelector<HTMLElement>('.nav-item--active')?.focus();
      }, 90);
    };
    window.addEventListener('popstate', onPopState);
    // Start on the current section in the side navigation: a predictable place
    // for a remote, rather than whatever happens to come first in the DOM.
    const initial = window.setTimeout(() => {
      const list = candidates();
      (list.find((el) => el.hasAttribute('data-focus-default')) ?? document.querySelector<HTMLElement>('.nav-item--active') ?? list[0])?.focus();
    }, 400);
    let repairTimer: number | undefined;
    const observer = new MutationObserver(() => {
      window.clearTimeout(repairTimer);
      repairTimer = window.setTimeout(() => {
        const active = document.activeElement;
        if (active instanceof HTMLElement && active !== document.body && active.isConnected && candidates().includes(active)) return;
        focusFirst();
      }, 100);
    });
    observer.observe(document.getElementById('root') ?? document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect(); window.clearTimeout(repairTimer);
      window.clearTimeout(initial);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('popstate', onPopState);
      document.documentElement.classList.remove('tv-mode');
    };
  }, [enabled]);
}

/** Drives the visible focus ring for TV rather than relying only on :focus-visible. */
export function useTvFocusClass(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      document.querySelectorAll('.tv-focused').forEach((el) => el.classList.remove('tv-focused'));
      if (target.matches(FOCUSABLE)) target.classList.add('tv-focused');
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [enabled]);
}

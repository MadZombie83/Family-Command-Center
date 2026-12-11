import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

const SCROLL_PAGE_RATIO = 0.78;

function isDownKey(event: KeyboardEvent<HTMLDivElement>): boolean {
  return event.key === 'ArrowDown' || event.key === 'PageDown' || event.keyCode === 40 || event.keyCode === 34;
}

function isUpKey(event: KeyboardEvent<HTMLDivElement>): boolean {
  return event.key === 'ArrowUp' || event.key === 'PageUp' || event.keyCode === 38 || event.keyCode === 33;
}

/**
 * A panel body that becomes a focusable scroll region only when its content is
 * taller than its slot. On a television, Up/Down then scrolls the panel and
 * Left/Right still changes pages. At either end the key is left alone, so the
 * remote can move focus out of the panel again.
 */
export function KioskScrollBody({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    const body = ref.current;
    if (!body) return;
    const check = () => {
      const next = body.scrollHeight > body.clientHeight + 1;
      setOverflowing((previous) => previous === next ? previous : next);
      if (!next && body.scrollTop !== 0) body.scrollTop = 0;
    };
    check();
    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(check);
    resizeObserver?.observe(body);
    if (body.firstElementChild) resizeObserver?.observe(body.firstElementChild);
    const mutationObserver = typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(check);
    mutationObserver?.observe(body, { childList: true, subtree: true, characterData: true });
    window.addEventListener('resize', check);
    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener('resize', check);
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!overflowing) return;
    const body = event.currentTarget;
    const maximum = body.scrollHeight - body.clientHeight;
    if (maximum <= 1) return;
    const down = isDownKey(event);
    const up = isUpKey(event);
    if (!down && !up) return;
    // Let the remote's spatial navigation leave the panel at its top or bottom.
    if (down && body.scrollTop >= maximum - 1) return;
    if (up && body.scrollTop <= 1) return;
    event.preventDefault();
    event.stopPropagation();
    const step = Math.max(72, Math.round(body.clientHeight * SCROLL_PAGE_RATIO));
    body.scrollTop = Math.max(0, Math.min(maximum, body.scrollTop + (down ? step : -step)));
  };

  return (
    <div
      ref={ref}
      className={`kiosk-panel__body ${overflowing ? 'kiosk-panel__body--scroll' : ''}`.trim()}
      role="group"
      aria-label={`${label} content`}
      tabIndex={overflowing ? 0 : undefined}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  );
}

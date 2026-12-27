import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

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

export interface KioskPagedRow {
  key: string;
  content: ReactNode;
  /** A heading or person header must stay on the same page as the next row. */
  keepWithNext?: boolean;
  /** A footer or reward line must stay with the row before it. */
  keepWithPrevious?: boolean;
  /** Short label for the first row of a page, such as the person's name. */
  pageLabel?: string;
  /** Groups related rows (for example one person's chores). */
  group?: string;
  /** The header to repeat at the top of a page that starts inside the group. */
  groupHeader?: ReactNode;
}

export interface KioskPageInfo {
  page: number;
  count: number;
  /** The pageLabel (or key) of the first row on each page. */
  firstLabels: string[];
}

/**
 * A fixed-height panel body that shows whole rows only. It measures every row
 * and splits the list into pages at row boundaries, keeping headings with
 * their first entry and repeating a person's header when their chores go on.
 * On a TV it advances by itself inside the page's dwell time and pauses while
 * someone is acting on a task. Off-page rows stay in the DOM for measuring but
 * are hidden, inert and removed from the accessibility tree.
 */
export function KioskPagedList({
  label,
  rows,
  className = '',
  rotateSeconds = 60,
  storageKey,
  paused = false,
  onPageChange,
}: {
  label: string;
  rows: KioskPagedRow[];
  className?: string;
  /** The page dwell. Each sub-page receives an equal share of it. */
  rotateSeconds?: number;
  /** Resume at the first unseen sub-page on the next visit. */
  storageKey?: string;
  paused?: boolean;
  onPageChange?: (info: KioskPageInfo) => void;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const rowsKey = rows.map((row) => row.key).join('|');
  const [pages, setPages] = useState<{ start: number; end: number; continuationHeight?: number }[]>([
    { start: 0, end: Math.max(1, rows.length) },
  ]);
  const [page, setPage] = useState(0);
  const [holding, setHolding] = useState(false);
  const holdTimer = useRef<number | null>(null);
  const restoredKey = useRef<string | null>(null);

  const measure = useCallback(() => {
    const body = bodyRef.current;
    const list = rowsRef.current;
    if (!body || list.length === 0) return;
    const track = trackRef.current;
    const trackStyle = track ? window.getComputedStyle(track) : null;
    const bodyStyle = window.getComputedStyle(body);
    const gap = parseFloat(trackStyle?.rowGap ?? '0') || 0;
    const padTop = parseFloat(bodyStyle.paddingTop) || 0;
    const padBottom = parseFloat(bodyStyle.paddingBottom) || 0;
    const available = body.clientHeight - padTop - padBottom;
    if (available <= 0) return;
    const heights = list.map((_, index) => rowRefs.current[index]?.offsetHeight ?? 0);
    const firstGroupIndex = new Map<string, number>();
    const groupHeaderHeight = new Map<string, number>();
    list.forEach((row, index) => {
      if (!row.group) return;
      if (!firstGroupIndex.has(row.group)) firstGroupIndex.set(row.group, index);
      if (row.groupHeader && !groupHeaderHeight.has(row.group)) groupHeaderHeight.set(row.group, heights[index] ?? 0);
    });
    const next: { start: number; end: number; continuationHeight?: number }[] = [];
    let start = 0;
    while (start < list.length) {
      // A page that starts inside a group repeats the group's header at the top.
      const group = list[start]?.group;
      const continuationHeight = group && start > (firstGroupIndex.get(group) ?? -1)
        ? (groupHeaderHeight.get(group) ?? 0) + gap
        : 0;
      let end = start;
      let used = continuationHeight;
      while (end < list.length) {
        const height = heights[end] ?? 0;
        const extra = end > start || continuationHeight > 0 ? gap : 0;
        if (end > start && used + extra + height > available + 1) break;
        used += extra + height;
        end += 1;
        // Do not leave a heading or person header at the bottom of a page.
        if (list[end - 1]?.keepWithNext && end < list.length) {
          const nextHeight = heights[end] ?? 0;
          if (used + gap + nextHeight > available + 1 && end - 1 > start) {
            end -= 1;
            break;
          }
        }
      }
      if (end === start) end = start + 1;
      next.push({ start, end, ...(continuationHeight > 0 ? { continuationHeight } : {}) });
      start = end;
    }
    setPages((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
  }, []);

  useLayoutEffect(() => {
    setPage(0);
    restoredKey.current = null;
    measure();
  }, [rowsKey, measure]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const track = trackRef.current;
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => measure());
    observer?.observe(body);
    if (track) observer?.observe(track);
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    let cancelled = false;
    if (fonts?.ready) {
      void fonts.ready.then(() => {
        if (!cancelled) measure();
      });
    }
    window.addEventListener('resize', measure);
    return () => {
      cancelled = true;
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  // Start at the first unseen sub-page after a short dwell on the last visit.
  useEffect(() => {
    if (!storageKey || pages.length < 2 || restoredKey.current === storageKey) return;
    restoredKey.current = storageKey;
    try {
      const saved = Number(window.sessionStorage.getItem(storageKey));
      if (Number.isInteger(saved) && saved > 0 && saved < pages.length) setPage(saved);
    } catch {
      /* private mode can block sessionStorage */
    }
  }, [storageKey, pages.length]);

  useEffect(() => {
    setPage((current) => Math.min(current, Math.max(0, pages.length - 1)));
  }, [pages.length]);

  const visiblePage = pages[Math.min(page, pages.length - 1)] ?? { start: 0, end: rows.length };
  const groupHeaders = new Map<string, ReactNode>();
  for (const row of rows) {
    if (row.group && row.groupHeader && !groupHeaders.has(row.group)) groupHeaders.set(row.group, row.groupHeader);
  }
  const continuation = visiblePage.continuationHeight
    ? groupHeaders.get(rows[visiblePage.start]?.group ?? '')
    : null;

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const first = rowRefs.current[visiblePage.start];
    const base = rowRefs.current[0];
    const offset = first && base ? first.offsetTop - base.offsetTop : 0;
    const shift = visiblePage.continuationHeight ?? 0;
    track.style.transform = `translateY(${-offset + shift}px)`;
  }, [visiblePage, rowsKey, pages]);

  const count = pages.length;
  const firstLabels = pages.map((item, index) => {
    const row = rows[item.start];
    return row?.pageLabel ?? row?.key ?? `page-${index + 1}`;
  });
  const firstLabelsKey = firstLabels.join('|');
  useEffect(() => {
    onPageChange?.({ page: Math.min(page, Math.max(0, count - 1)), count, firstLabels });
    // firstLabels is derived from pages; the joined key avoids a new callback loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, count, firstLabelsKey, onPageChange]);

  // Store the next sub-page so a short dwell resumes with the first unseen group.
  useEffect(() => {
    if (!storageKey || count < 2) return;
    try {
      window.sessionStorage.setItem(storageKey, String((page + 1) % count));
    } catch {
      /* private mode can block sessionStorage */
    }
  }, [storageKey, page, count]);

  useEffect(() => {
    if (count < 2 || paused || holding) return;
    const delay = Math.max(4000, Math.round((rotateSeconds * 1000) / count));
    const timer = window.setTimeout(() => {
      setPage((current) => (current + 1) % count);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [count, paused, holding, rotateSeconds, page]);

  useEffect(() => () => {
    if (holdTimer.current) window.clearTimeout(holdTimer.current);
  }, []);

  const hold = () => {
    setHolding(true);
    if (holdTimer.current) window.clearTimeout(holdTimer.current);
    holdTimer.current = window.setTimeout(() => setHolding(false), 20_000);
  };

  return (
    <div
      ref={bodyRef}
      className={`kiosk-panel__body kiosk-paged ${className}`.trim()}
      role="group"
      aria-label={`${label} content`}
      onFocusCapture={hold}
      onPointerDownCapture={hold}
    >
      {continuation ? (
        <div className="kiosk-paged__continuation" aria-hidden="true">{continuation}</div>
      ) : null}
      <div ref={trackRef} className="kiosk-paged__track">
        {rows.map((row, index) => {
          const visible = index >= visiblePage.start && index < visiblePage.end;
          return (
            <div
              key={row.key}
              ref={(element) => {
                rowRefs.current[index] = element;
              }}
              className="kiosk-paged__row"
              data-kiosk-row={row.key}
              aria-hidden={visible ? undefined : true}
              {...(visible ? {} : { inert: true })}
            >
              {row.content}
            </div>
          );
        })}
      </div>
    </div>
  );
}

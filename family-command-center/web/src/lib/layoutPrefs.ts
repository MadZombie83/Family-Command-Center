import { useCallback, useState } from 'react';

/**
 * Per-device dashboard arrangement. The order of the four panels is a personal
 * preference like the colour scheme, so it stays in localStorage rather than on
 * the server: a parent's phone can put bills first while the TV keeps chores.
 */
export type DashboardPanel = 'appointments' | 'chores' | 'groceries' | 'bills';

export const DASHBOARD_PANELS: { id: DashboardPanel; label: string }[] = [
  { id: 'appointments', label: 'Appointments' },
  { id: 'chores', label: 'Chores' },
  { id: 'groceries', label: 'Groceries' },
  { id: 'bills', label: 'Upcoming bills' },
];

export const DEFAULT_PANEL_ORDER: DashboardPanel[] = ['appointments', 'chores', 'groceries', 'bills'];

const STORAGE_KEY = 'fcc.dashboard.order.v1';

export function loadDashboardOrder(): DashboardPanel[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...DEFAULT_PANEL_ORDER];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...DEFAULT_PANEL_ORDER];
    const known = parsed.filter((entry): entry is DashboardPanel =>
      DEFAULT_PANEL_ORDER.includes(entry as DashboardPanel),
    );
    // Fill in anything a future version adds, without dropping the saved order.
    return [...known, ...DEFAULT_PANEL_ORDER.filter((panel) => !known.includes(panel))];
  } catch {
    return [...DEFAULT_PANEL_ORDER];
  }
}

export function useDashboardOrder(): [DashboardPanel[], (next: DashboardPanel[]) => void] {
  const [order, setOrder] = useState<DashboardPanel[]>(() => loadDashboardOrder());
  const save = useCallback((next: DashboardPanel[]) => {
    setOrder(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* the preference simply does not persist */
    }
  }, []);
  return [order, save];
}

/** Moves one panel one place earlier or later, clamped at the ends. */
export function movePanel(order: DashboardPanel[], panel: DashboardPanel, direction: -1 | 1): DashboardPanel[] {
  const index = order.indexOf(panel);
  if (index < 0) return order;
  const target = Math.min(order.length - 1, Math.max(0, index + direction));
  if (target === index) return order;
  const next = [...order];
  next.splice(index, 1);
  next.splice(target, 0, panel);
  return next;
}

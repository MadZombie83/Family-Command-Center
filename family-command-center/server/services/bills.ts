import { all, bool, get, run } from '../db.js';
import type { Bill, BillOccurrence, BillPayment, Budget } from '../../shared/types.js';
import { newId } from '../lib/ids.js';
import {
  compareDate,
  diffDays,
  endOfMonth,
  localDate,
  monthKey,
  nowIso,
  startOfMonth,
} from '../lib/time.js';
import { billDatesInRange } from './recurrence.js';

export interface BillRow {
  id: string;
  household_id: string;
  name: string;
  provider: string | null;
  amount_cents: number;
  category: string;
  recurrence: Bill['recurrence'];
  due_date: string;
  autopay: number;
  notes: string | null;
  active: number;
  icon: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

interface PaymentRow {
  id: string;
  bill_id: string;
  period_key: string;
  amount_cents: number;
  status: BillPayment['status'];
  paid_at: string | null;
  paid_by: string | null;
  method: string | null;
  note: string | null;
  version: number;
}

export function toBill(row: BillRow): Bill {
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    amountCents: row.amount_cents,
    category: row.category,
    recurrence: row.recurrence,
    dueDate: row.due_date,
    autopay: bool(row.autopay),
    notes: row.notes,
    active: bool(row.active),
    icon: row.icon,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  };
}

function toPayment(row: PaymentRow): BillPayment {
  return {
    id: row.id,
    billId: row.bill_id,
    periodKey: row.period_key,
    amountCents: row.amount_cents,
    status: row.status,
    paidAt: row.paid_at,
    paidBy: row.paid_by,
    method: row.method,
    note: row.note,
    version: row.version,
  };
}

export function listBills(includeInactive = false): Bill[] {
  const rows = all<BillRow>(
    `SELECT * FROM bills ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY due_date, name`,
  );
  return rows.map(toBill);
}

export function getBill(id: string): Bill | undefined {
  const row = get<BillRow>('SELECT * FROM bills WHERE id = ?', id);
  return row ? toBill(row) : undefined;
}

export function paymentsForBill(billId: string): BillPayment[] {
  return all<PaymentRow>('SELECT * FROM bill_payments WHERE bill_id = ? ORDER BY period_key DESC', billId).map(
    toPayment,
  );
}

/** Bill occurrences in a local date window, each with its recorded payment (if any). */
export function occurrences(fromDate: string, toDate: string, today: string): BillOccurrence[] {
  const bills = listBills();
  const payments = new Map<string, BillPayment>();
  for (const row of all<PaymentRow>('SELECT * FROM bill_payments')) {
    payments.set(`${row.bill_id}:${row.period_key}`, toPayment(row));
  }
  const out: BillOccurrence[] = [];
  for (const bill of bills) {
    for (const dueDate of billDatesInRange(bill, fromDate, toDate)) {
      const payment = payments.get(`${bill.id}:${dueDate}`) ?? null;
      const daysUntilDue = diffDays(today, dueDate);
      out.push({
        bill,
        dueDate,
        periodKey: dueDate,
        payment,
        daysUntilDue,
        overdue: daysUntilDue < 0 && payment?.status !== 'confirmed',
      });
    }
  }
  out.sort((a, b) => compareDate(a.dueDate, b.dueDate));
  return out;
}

export function nextOccurrenceFor(bill: Bill, today: string): BillOccurrence | null {
  const horizon = new Date(Date.parse(`${today}T00:00:00Z`) + 400 * 86_400_000).toISOString().slice(0, 10);
  const list = occurrences(today, horizon, today).filter((o) => o.bill.id === bill.id);
  return list[0] ?? null;
}

export function recordPayment(input: {
  billId: string;
  periodKey: string;
  amountCents?: number;
  status: BillPayment['status'];
  profileId: string;
  method?: string | null;
  note?: string | null;
}): void {
  const bill = getBill(input.billId);
  if (!bill) throw new Error('Bill not found');
  const existing = get<PaymentRow>(
    'SELECT * FROM bill_payments WHERE bill_id = ? AND period_key = ?',
    input.billId,
    input.periodKey,
  );
  if (existing) {
    run(
      `UPDATE bill_payments SET status = ?, amount_cents = ?, paid_at = ?, paid_by = ?, method = COALESCE(?, method),
        note = COALESCE(?, note), version = version + 1 WHERE id = ?`,
      input.status,
      input.amountCents ?? bill.amountCents,
      input.status === 'confirmed' ? nowIso() : existing.paid_at,
      input.status === 'confirmed' ? input.profileId : existing.paid_by,
      input.method ?? null,
      input.note ?? null,
      existing.id,
    );
    return;
  }
  run(
    `INSERT INTO bill_payments (id, bill_id, period_key, amount_cents, status, paid_at, paid_by, method, note, version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    newId('pay'),
    input.billId,
    input.periodKey,
    input.amountCents ?? bill.amountCents,
    input.status,
    input.status === 'confirmed' ? nowIso() : null,
    input.status === 'confirmed' ? input.profileId : null,
    input.method ?? null,
    input.note ?? null,
  );
}

export function clearPayment(billId: string, periodKey: string): void {
  run('DELETE FROM bill_payments WHERE bill_id = ? AND period_key = ?', billId, periodKey);
}

export function listBudgets(): Budget[] {
  return all<{ id: string; category: string; monthly_limit_cents: number }>(
    'SELECT id, category, monthly_limit_cents FROM budgets ORDER BY category',
  ).map((row) => ({
    id: row.id,
    category: row.category,
    monthlyLimitCents: row.monthly_limit_cents,
  }));
}

export interface BudgetLine {
  category: string;
  limitCents: number;
  spentCents: number;
  percent: number;
}

export interface BillSummary {
  month: string;
  dueThisMonthCents: number;
  confirmedThisMonthCents: number;
  unpaidCount: number;
  overdueCount: number;
  autopayUpcoming: number;
  totalBudgetCents: number;
  /** Spending against the month's category budgets: confirmed bills plus manual expenses, once each. */
  spentThisMonthCents: number;
  /** Planned minus spent. Negative when the month is over budget. Null when no budget is set. */
  budgetRemainingCents: number | null;
  /** Spent as a rounded percentage of planned, uncapped so overspend is visible. */
  budgetPercentUsed: number;
  budgetLines: BudgetLine[];
  byCategory: Record<string, number>;
}

export function summary(month: string, today: string): BillSummary {
  const first = startOfMonth(`${month}-01`);
  const last = endOfMonth(first);
  const monthOccurrences = occurrences(first, last, today);
  const budgets = listBudgets();
  const byCategory: Record<string, number> = {};
  let dueTotal = 0;
  let confirmed = 0;
  let unpaidCount = 0;
  let overdueCount = 0;
  let autopayUpcoming = 0;

  for (const occ of monthOccurrences) {
    const amount = occ.payment?.amountCents ?? occ.bill.amountCents;
    dueTotal += amount;
    if (occ.payment?.status === 'confirmed') {
      confirmed += amount;
      byCategory[occ.bill.category] = (byCategory[occ.bill.category] ?? 0) + amount;
    } else {
      unpaidCount += 1;
      if (occ.overdue) overdueCount += 1;
      if (occ.bill.autopay) autopayUpcoming += 1;
    }
  }

  // Manual expenses also count against the month's category budgets.
  const expenses = all<{ category: string; total: number }>(
    'SELECT category, SUM(amount_cents) AS total FROM expenses WHERE spent_on >= ? AND spent_on <= ? GROUP BY category',
    first,
    last,
  );
  for (const row of expenses) {
    byCategory[row.category] = (byCategory[row.category] ?? 0) + row.total;
  }

  const totalBudgetCents = budgets.reduce((sum, b) => sum + b.monthlyLimitCents, 0);
  const budgetLines: BudgetLine[] = budgets.map((b) => {
    const spent = byCategory[b.category] ?? 0;
    return {
      category: b.category,
      limitCents: b.monthlyLimitCents,
      spentCents: spent,
      percent: b.monthlyLimitCents > 0 ? Math.min(100, Math.round((spent / b.monthlyLimitCents) * 100)) : 0,
    };
  });
  // One shared spending-vs-plan calculation in cents. Every screen reads these
  // fields, so the desktop, phone and kiosk totals cannot drift apart. Category
  // spending above includes each confirmed bill and each manual expense once.
  const spentThisMonthCents = budgetLines.reduce((sum, line) => sum + line.spentCents, 0);
  const budgetRemainingCents = totalBudgetCents > 0 ? totalBudgetCents - spentThisMonthCents : null;
  const budgetPercentUsed = totalBudgetCents > 0
    ? Math.round((spentThisMonthCents / totalBudgetCents) * 100)
    : 0;

  return {
    month,
    dueThisMonthCents: dueTotal,
    confirmedThisMonthCents: confirmed,
    unpaidCount,
    overdueCount,
    autopayUpcoming,
    totalBudgetCents,
    spentThisMonthCents,
    budgetRemainingCents,
    budgetPercentUsed,
    budgetLines,
    byCategory,
  };
}

export function totalSpentInMonth(month: string): number {
  const first = startOfMonth(`${month}-01`);
  const last = endOfMonth(first);
  const payments = get<{ total: number | null }>(
    `SELECT SUM(amount_cents) AS total FROM bill_payments WHERE status = 'confirmed' AND period_key >= ? AND period_key <= ?`,
    first,
    last,
  );
  const expenses = get<{ total: number | null }>(
    'SELECT SUM(amount_cents) AS total FROM expenses WHERE spent_on >= ? AND spent_on <= ?',
    first,
    last,
  );
  return (payments?.total ?? 0) + (expenses?.total ?? 0);
}

export function todayLocal(tz: string): string {
  return localDate(nowIso(), tz);
}

export function monthOf(dateIso: string, tz: string): string {
  return monthKey(localDate(dateIso, tz));
}

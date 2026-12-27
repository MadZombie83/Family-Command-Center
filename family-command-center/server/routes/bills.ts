import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { all, get, run } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import { addDays, isDateString, localDate, monthKey, nowIso } from '../lib/time.js';
import { assertSameOrigin, financesLockedForDevice, requireAuth, requirePermission } from '../auth/guards.js';
import { commit } from '../http/helpers.js';
import {
  listBills,
  listBudgets,
  occurrences,
  recordPayment,
  summary,
  toBill,
  type BillRow,
} from '../services/bills.js';

const billSchema = z.object({
  name: z.string().trim().min(1).max(120),
  provider: z.string().max(120).nullable().optional(),
  amountCents: z.number().int().min(0).max(100_000_000),
  category: z.string().max(60).default('Household'),
  recurrence: z.enum(['MONTHLY', 'QUARTERLY', 'ANNUAL', 'WEEKLY', 'ONCE']).default('MONTHLY'),
  dueDate: z.string().refine(isDateString),
  autopay: z.boolean().default(false),
  notes: z.string().max(1000).nullable().optional(),
  icon: z.string().max(40).nullable().optional(),
  active: z.boolean().optional(),
});

export default async function billRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  app.get('/api/bills', async (request) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'view_finances');
    const q = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }).parse(request.query);
    const tz = ctx.household.timezone;
    const today = localDate(nowIso(), tz);
    const month = q.month ?? monthKey(today);
    // A shared TV learns that the Bills section exists, but never receives
    // names, providers, dates, amounts or budget totals until a parent unlocks.
    if (financesLockedForDevice(ctx)) {
      return {
        month,
        today,
        locked: true,
        bills: [],
        monthOccurrences: [],
        upcoming: [],
        summary: {
          month,
          dueThisMonthCents: 0,
          confirmedThisMonthCents: 0,
          unpaidCount: 0,
          overdueCount: 0,
          autopayUpcoming: 0,
          totalBudgetCents: 0,
          spentThisMonthCents: 0,
          budgetRemainingCents: null,
          budgetPercentUsed: 0,
          budgetLines: [],
          byCategory: {},
        },
        budgets: [],
        expenses: [],
        categories: ctx.household.settings.billCategories,
      };
    }
    const monthStart = `${month}-01`;
    const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
      .toISOString()
      .slice(0, 10);
    const monthOccurrences = occurrences(monthStart, monthEnd, today);
    const upcoming = occurrences(today, addDays(today, 45), today).slice(0, 12);
    const expenses = all<{
      id: string;
      category: string;
      amount_cents: number;
      spent_on: string;
      note: string | null;
      trip_id: string | null;
    }>('SELECT * FROM expenses WHERE spent_on >= ? AND spent_on <= ? ORDER BY spent_on DESC', monthStart, monthEnd);
    return {
      month,
      today,
      locked: false,
      bills: listBills(),
      monthOccurrences,
      upcoming,
      summary: summary(month, today),
      budgets: listBudgets(),
      expenses: expenses.map((row) => ({
        id: row.id,
        category: row.category,
        amountCents: row.amount_cents,
        spentOn: row.spent_on,
        note: row.note,
        tripId: row.trip_id,
      })),
      categories: ctx.household.settings.billCategories,
    };
  });

  app.post('/api/bills', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_finances');
    const body = billSchema.parse(request.body);
    const id = newId('bil');
    const now = nowIso();
    run(
      `INSERT INTO bills (id, household_id, name, provider, amount_cents, category, recurrence, due_date, autopay,
         notes, active, icon, created_at, updated_at, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 1)`,
      id,
      ctx.household.id,
      body.name,
      body.provider ?? null,
      body.amountCents,
      body.category,
      body.recurrence,
      body.dueDate,
      body.autopay ? 1 : 0,
      body.notes ?? null,
      body.icon ?? null,
      now,
      now,
    );
    commit(['bills', 'dashboard'], ctx.profile.id);
    reply.code(201);
    return { id };
  });

  app.patch('/api/bills/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_finances');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = billSchema.partial().extend({ version: z.number().int().optional() }).parse(request.body);
    const row = get<BillRow>('SELECT * FROM bills WHERE id = ?', id);
    if (!row) throw ApiError.notFound('That bill no longer exists');
    if (body.version != null && body.version !== row.version) {
      throw ApiError.conflict('This bill changed on another device', toBill(row));
    }
    run(
      `UPDATE bills SET name = ?, provider = ?, amount_cents = ?, category = ?, recurrence = ?, due_date = ?,
         autopay = ?, notes = ?, icon = ?, active = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
      body.name ?? row.name,
      body.provider === undefined ? row.provider : body.provider,
      body.amountCents ?? row.amount_cents,
      body.category ?? row.category,
      body.recurrence ?? row.recurrence,
      body.dueDate ?? row.due_date,
      body.autopay === undefined ? row.autopay : body.autopay ? 1 : 0,
      body.notes === undefined ? row.notes : body.notes,
      body.icon === undefined ? row.icon : body.icon,
      body.active === undefined ? row.active : body.active ? 1 : 0,
      nowIso(),
      id,
    );
    commit(['bills', 'dashboard'], ctx.profile.id);
    return { ok: true };
  });

  app.delete('/api/bills/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_finances');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    run('DELETE FROM bills WHERE id = ?', id);
    commit(['bills', 'dashboard'], ctx.profile.id);
    return { ok: true };
  });

  /**
   * Record a payment. "Scheduled" (autopay) and "confirmed" are deliberately
   * separate: a bill marked autopay is never assumed to be paid.
   */
  app.post('/api/bills/:id/payments', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_finances');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = z
      .object({
        periodKey: z.string().refine(isDateString),
        status: z.enum(['scheduled', 'confirmed', 'skipped']),
        amountCents: z.number().int().min(0).optional(),
        method: z.string().max(60).nullable().optional(),
        note: z.string().max(500).nullable().optional(),
      })
      .parse(request.body);
    recordPayment({
      billId: id,
      periodKey: body.periodKey,
      status: body.status,
      amountCents: body.amountCents,
      method: body.method ?? null,
      note: body.note ?? null,
      profileId: ctx.profile.id,
    });
    commit(['bills', 'dashboard'], ctx.profile.id);
    return { ok: true };
  });

  app.delete('/api/bills/:id/payments/:periodKey', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_finances');
    const { id, periodKey } = z.object({ id: z.string(), periodKey: z.string() }).parse(request.params);
    run('DELETE FROM bill_payments WHERE bill_id = ? AND period_key = ?', id, periodKey);
    commit(['bills', 'dashboard'], ctx.profile.id);
    return { ok: true };
  });

  app.put('/api/budgets', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_finances');
    const body = z
      .object({
        budgets: z.array(
          z.object({ category: z.string().min(1).max(60), monthlyLimitCents: z.number().int().min(0) }),
        ),
      })
      .parse(request.body);
    for (const budget of body.budgets) {
      run(
        `INSERT INTO budgets (id, household_id, category, monthly_limit_cents) VALUES (?, ?, ?, ?)
         ON CONFLICT(household_id, category) DO UPDATE SET monthly_limit_cents = excluded.monthly_limit_cents`,
        newId('bdg'),
        ctx.household.id,
        budget.category,
        budget.monthlyLimitCents,
      );
    }
    run(
      'DELETE FROM budgets WHERE household_id = ? AND category NOT IN (SELECT value FROM json_each(?))',
      ctx.household.id,
      JSON.stringify(body.budgets.map((b) => b.category)),
    );
    commit(['bills', 'dashboard'], ctx.profile.id);
    return { budgets: listBudgets() };
  });

  app.post('/api/expenses', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_finances');
    const body = z
      .object({
        category: z.string().min(1).max(60),
        amountCents: z.number().int().min(1),
        spentOn: z.string().refine(isDateString),
        note: z.string().max(300).nullable().optional(),
        tripId: z.string().nullable().optional(),
      })
      .parse(request.body);
    const id = newId('exp');
    run(
      `INSERT INTO expenses (id, household_id, category, amount_cents, spent_on, note, trip_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      ctx.household.id,
      body.category,
      body.amountCents,
      body.spentOn,
      body.note ?? null,
      body.tripId ?? null,
      ctx.profile.id,
      nowIso(),
    );
    commit(['bills', 'dashboard', 'trips'], ctx.profile.id);
    reply.code(201);
    return { id };
  });

  app.delete('/api/expenses/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_finances');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    run('DELETE FROM expenses WHERE id = ?', id);
    commit(['bills', 'dashboard', 'trips'], ctx.profile.id);
    return { ok: true };
  });
}

import { useMemo, useState } from 'react';
import type { BillOccurrence, Budget } from '../../../shared/types.js';
import { useApp, useResource } from '../lib/store.js';
import { EmptyState, Field, Modal, Page, Panel, Stat } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { addDays, cents, monthLabel, relativeDay, todayIn } from '../lib/format.js';

interface BillsResponse {
  month: string;
  today: string;
  locked: boolean;
  bills: any[];
  monthOccurrences: BillOccurrence[];
  upcoming: BillOccurrence[];
  summary: {
    month: string;
    dueThisMonthCents: number;
    confirmedThisMonthCents: number;
    unpaidCount: number;
    overdueCount: number;
    autopayUpcoming: number;
    totalBudgetCents: number;
    spentThisMonthCents: number;
    budgetRemainingCents: number | null;
    budgetPercentUsed: number;
    budgetLines: { category: string; limitCents: number; spentCents: number; percent: number }[];
    byCategory: Record<string, number>;
  };
  budgets: Budget[];
  expenses: { id: string; category: string; amountCents: number; spentOn: string; note: string | null }[];
  categories: string[];
}

export function BillsPage() {
  const { can, mutate, notify, timezone, can: canDo, unlockFinances, readOnly } = useApp();
  const today = todayIn(timezone);
  const [monthOffset, setMonthOffset] = useState(0);
  const month = useMemo(() => {
    const [y, m] = today.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1 + monthOffset, 1));
    return date.toISOString().slice(0, 7);
  }, [today, monthOffset]);

  const canView = can('view_finances');
  const canEditBills = !readOnly && canDo('edit_finances');
  const { data, loading, refresh } = useResource<BillsResponse>(canView ? `/api/bills?month=${month}` : null, [month], {
    scopes: ['bills', 'dashboard'],
  });

  const [addOpen, setAddOpen] = useState(false);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockSecret, setUnlockSecret] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [billForm, setBillForm] = useState({
    name: '',
    provider: '',
    amount: '',
    category: 'Utilities',
    recurrence: 'MONTHLY',
    dueDate: today,
    autopay: false,
  });
  const [budgetDraft, setBudgetDraft] = useState<Record<string, string>>({});

  const unlock = async () => {
    if (!unlockSecret) return;
    setUnlocking(true);
    try {
      await unlockFinances(unlockSecret);
      notify('Finances unlocked for 15 minutes', 'success');
      setUnlockOpen(false);
      setUnlockSecret('');
      await refresh();
    } catch {
      setUnlockSecret('');
    } finally {
      setUnlocking(false);
    }
  };

  if (!canView) {
    return (
      <Page title="Bills" subtitle="Household finances" icon="receipt" help="bills">
        <div className="banner banner--warn">
          <Icon name="lock" size={16} />
          Financial details are private. Ask a parent or the household administrator to sign in to see bills and budgets.
        </div>
      </Page>
    );
  }

  if (data?.locked) {
    return (
      <Page title="Bills & Budget" subtitle={monthLabel(month)} icon="receipt" help="bills">
        <div className="banner banner--warn">
          <Icon name="lock" size={16} />
          Financial details are hidden on this shared TV. A parent can unlock them with a PIN for 15 minutes.
        </div>
        <div className="action-bar" style={{ marginTop: 18 }}>
          <button className="action-bar__btn action-bar__btn--green" onClick={() => setUnlockOpen(true)} data-focusable>
            <Icon name="unlock" size={20} /> Unlock with parent PIN
          </button>
        </div>
        <Modal
          open={unlockOpen}
          onClose={() => setUnlockOpen(false)}
          title="Unlock finances"
          icon="lock"
          footer={
            <>
              <div className="spacer" />
              <button className="btn btn--ghost" onClick={() => setUnlockOpen(false)}>
                Cancel
              </button>
              <button className="btn btn--primary" onClick={() => void unlock()} disabled={unlocking || !unlockSecret} data-focusable>
                {unlocking ? 'Checking…' : 'Unlock for 15 minutes'}
              </button>
            </>
          }
        >
          <p className="muted" style={{ fontSize: 13 }}>
            Amounts stay hidden on the shared TV until a parent enters their PIN. Parent devices are unaffected.
          </p>
          <label className="field">
            <span className="field__label">Parent PIN or password</span>
            <input
              className="input"
              type="password"
              value={unlockSecret}
              onChange={(event) => setUnlockSecret(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void unlock();
              }}
              autoFocus
            />
          </label>
        </Modal>
      </Page>
    );
  }

  const occurrences = data?.monthOccurrences ?? [];
  const unpaid = occurrences.filter((o) => o.payment?.status !== 'confirmed');
  const soon = occurrences.filter((o) => {
    const days = Math.round((Date.parse(`${o.dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
    return days <= 7;
  });
  const autopay = data?.upcoming.filter((o) => o.bill.autopay && o.payment?.status !== 'confirmed').slice(0, 5) ?? [];
  const budgetRemaining = data?.summary.budgetRemainingCents ?? 0;
  const spentThisMonth = data?.summary.spentThisMonthCents ?? 0;
  const budgetPercent = data?.summary.budgetPercentUsed ?? 0;

  const markPaid = async (occurrence: BillOccurrence, status: 'confirmed' | 'scheduled') => {
    if (readOnly) {
      notify('TV mode is view-only. Record payments from a phone or computer.', 'info');
      return;
    }
    await mutate('POST', `/api/bills/${occurrence.bill.id}/payments`, {
      periodKey: occurrence.periodKey,
      status,
      amountCents: occurrence.bill.amountCents,
    });
    notify(status === 'confirmed' ? `${occurrence.bill.name} marked paid` : 'Recorded as scheduled — confirm once it clears', 'success');
    await refresh();
  };

  const saveBill = async () => {
    if (readOnly) return;
    const amountCents = Math.round(Number(billForm.amount) * 100);
    if (!billForm.name.trim() || !Number.isFinite(amountCents) || amountCents <= 0) {
      notify('Enter a name and an amount', 'error');
      return;
    }
    await mutate('POST', '/api/bills', {
      name: billForm.name,
      provider: billForm.provider || null,
      amountCents,
      category: billForm.category,
      recurrence: billForm.recurrence,
      dueDate: billForm.dueDate,
      autopay: billForm.autopay,
    });
    notify('Bill added', 'success');
    setAddOpen(false);
    setBillForm({ name: '', provider: '', amount: '', category: 'Utilities', recurrence: 'MONTHLY', dueDate: today, autopay: false });
    await refresh();
  };

  const saveBudgets = async () => {
    if (readOnly) return;
    const budgets = Object.entries(budgetDraft)
      .map(([category, value]) => ({ category, monthlyLimitCents: Math.round(Number(value || 0) * 100) }))
      .filter((b) => b.monthlyLimitCents > 0);
    await mutate('PUT', '/api/budgets', { budgets });
    notify('Budgets saved', 'success');
    setBudgetOpen(false);
    await refresh();
  };

  const removeBill = async (occurrence: BillOccurrence) => {
    if (!canEditBills) return;
    if (!window.confirm(`Delete “${occurrence.bill.name}”? Its recorded payments are removed too.`)) return;
    try {
      await mutate('DELETE', `/api/bills/${occurrence.bill.id}`);
    } catch {
      return;
    }
    notify(`${occurrence.bill.name} deleted`, 'success');
    await refresh();
  };

  const removePayment = async (occurrence: BillOccurrence) => {
    if (!canEditBills || !occurrence.payment) return;
    if (!window.confirm(`Remove the recorded payment for “${occurrence.bill.name}” on ${occurrence.dueDate}?`)) return;
    try {
      await mutate('DELETE', `/api/bills/${occurrence.bill.id}/payments/${encodeURIComponent(occurrence.periodKey)}`);
    } catch {
      return;
    }
    notify('Payment removed', 'success');
    await refresh();
  };

  return (
    <div className="page">
      <Page
        title="Bills & Budget"
        subtitle={monthLabel(month)}
        icon="receipt"
        help="bills"
        actions={
          <div className="chip-row">
            <button className="btn btn--icon btn--sm" onClick={() => setMonthOffset(monthOffset - 1)} aria-label="Previous month" data-focusable>
              <Icon name="chevronLeft" size={15} />
            </button>
            <button className="btn btn--sm" onClick={() => setMonthOffset(0)} data-focusable>
              This month
            </button>
            <button className="btn btn--icon btn--sm" onClick={() => setMonthOffset(monthOffset + 1)} aria-label="Next month" data-focusable>
              <Icon name="chevronRight" size={15} />
            </button>
            <button className="btn btn--sm btn--primary" onClick={() => setAddOpen(true)} disabled={readOnly} data-focusable>
              <Icon name="plus" size={14} /> Add bill
            </button>
          </div>
        }
      />

      <div className="stat-row">
        <Stat
          icon="calendar"
          accent="purple"
          label="Due this week"
          value={cents(soon.reduce((sum, o) => sum + (o.payment?.amountCents ?? o.bill.amountCents), 0))}
          sub={`${soon.length} bill${soon.length === 1 ? '' : 's'} in the next 7 days`}
        />
        <Stat
          icon="wallet"
          accent="blue"
          label="Total this month"
          value={cents(data?.summary.dueThisMonthCents ?? 0)}
          sub={`${cents(data?.summary.confirmedThisMonthCents ?? 0)} confirmed paid`}
        />
        <Stat
          icon="refresh"
          accent="green"
          label="Autopay upcoming"
          value={data?.summary.autopayUpcoming ?? 0}
          sub="Not confirmed until you say so"
        />
        <Stat
          icon="trophy"
          accent="amber"
          label="Budget remaining"
          value={data?.summary.totalBudgetCents ? cents(budgetRemaining) : '—'}
          sub={
            data?.summary.totalBudgetCents
              ? `${cents(spentThisMonth)} spent of ${cents(data.summary.totalBudgetCents)} · ${budgetPercent}% used`
              : 'No budgets set'
          }
          progress={data?.summary.totalBudgetCents ? Math.min(100, budgetPercent) : 0}
        />
      </div>

      <div className="three-col">
        <Panel title="Due Soon Bills" subtitle="Upcoming by due date" icon="calendar" accent="blue" scroll tall>
          {loading && !data ? <div className="skeleton" style={{ height: 160 }} /> : null}
          {occurrences.length === 0 && !loading ? <EmptyState icon="receipt" title="No bills this month" hint="Add your recurring bills once and they repeat." /> : null}
          {occurrences.map((occurrence) => {
            const paid = occurrence.payment?.status === 'confirmed';
            return (
              <div key={`${occurrence.bill.id}:${occurrence.periodKey}`} className={`bill-row bill-row--responsive ${paid ? '' : 'row-item--accent'}`}>
                <span className="bill-row__icon" style={paid ? { borderColor: '#1f8a53', color: '#86efac' } : undefined}>
                  <Icon name={paid ? 'check' : 'wallet'} size={15} />
                </span>
                <div className="bill-row__main">
                  <div className="bill-row__name">{occurrence.bill.name}</div>
                  <div className="bill-row__meta">
                    {relativeDay(occurrence.dueDate, today)} · {occurrence.bill.provider ?? occurrence.bill.category}
                  </div>
                </div>
                <div className="bill-row__price">
                  <div className="bill-row__amount">{cents(occurrence.bill.amountCents)}</div>
                  <div style={{ marginTop: 2 }}>
                    {paid ? (
                      <span className="pill pill--done">Paid</span>
                    ) : occurrence.overdue ? (
                      <span className="pill pill--overdue">Overdue</span>
                    ) : occurrence.bill.autopay ? (
                      <span className="pill pill--info">Autopay</span>
                    ) : (
                      <span className="pill pill--todo">Unpaid</span>
                    )}
                  </div>
                </div>
                <div className="bill-row__actions">
                  {!paid ? (
                    <button
                      className="btn btn--sm"
                      onClick={() => void markPaid(occurrence, 'confirmed')}
                      disabled={readOnly}
                      data-focusable
                      title="Record this bill as paid"
                    >
                      Mark paid
                    </button>
                  ) : null}
                  {occurrence.payment ? (
                    <button
                      className="btn btn--sm btn--ghost"
                      onClick={() => void removePayment(occurrence)}
                      disabled={!canEditBills}
                      data-focusable
                      title="Remove this recorded payment"
                      aria-label={`Remove payment for ${occurrence.bill.name}`}
                    >
                      Undo
                    </button>
                  ) : null}
                  <button
                    className="btn btn--icon btn--sm btn--ghost bill-row__delete"
                    onClick={() => void removeBill(occurrence)}
                    disabled={!canEditBills}
                    data-focusable
                    title="Delete bill"
                    aria-label={`Delete bill ${occurrence.bill.name}`}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </div>
            );
          })}
          {unpaid.length > 0 ? (
            <div className="banner banner--warn" style={{ marginTop: 6 }}>
              <Icon name="alert" size={15} /> {unpaid.length} bill{unpaid.length === 1 ? '' : 's'} still unconfirmed this month.
            </div>
          ) : null}
        </Panel>

        <Panel
          title="Monthly Budget"
          subtitle={`Spending vs plan · ${monthLabel(month)}`}
          icon="wallet"
          accent="green"
          scroll
          action={
            canDo('edit_finances') ? (
              <button
                className="panel__action"
                onClick={() => {
                  const draft: Record<string, string> = {};
                  for (const budget of data?.budgets ?? []) draft[budget.category] = String(budget.monthlyLimitCents / 100);
                  setBudgetDraft(draft);
                  setBudgetOpen(true);
                }}
                data-focusable
              >
                Edit
              </button>
            ) : null
          }
          foot={
            <div className="row gap-10">
              <div style={{ flex: 1 }}>
                <div className="row" style={{ justifyContent: 'space-between', fontSize: 12.5, marginBottom: 4 }}>
                  <span className="muted">Total spent</span>
                  <span className="num">
                    {cents(spentThisMonth)} / {cents(data?.summary.totalBudgetCents ?? 0)} · {budgetPercent}%
                  </span>
                </div>
                <div className="progress">
                  <div
                    className={`progress__fill${budgetPercent > 100 ? ' progress__fill--over' : ''}`}
                    style={{ width: `${Math.min(100, budgetPercent)}%` }}
                  />
                </div>
              </div>
            </div>
          }
        >
          {(data?.summary.budgetLines ?? []).length === 0 ? (
            <EmptyState icon="wallet" title="No budgets yet" hint="Set monthly limits per category." />
          ) : null}
          {(data?.summary.budgetLines ?? []).map((line) => (
            <div key={line.category} className="budget-line">
              <div className="budget-line__head">
                <Icon name="tag" size={13} />
                {line.category}
                <span className="budget-line__values">
                  {cents(line.spentCents)} / {cents(line.limitCents)}
                </span>
              </div>
              <div className="progress">
                <div
                  className="progress__fill"
                  style={{
                    width: `${line.percent}%`,
                    background: line.percent >= 100 ? 'linear-gradient(90deg,#ef4444,#f87171)' : line.percent > 80 ? 'linear-gradient(90deg,#f5a524,#fbbf24)' : undefined,
                  }}
                />
              </div>
            </div>
          ))}
        </Panel>

        <div className="stack gap-12">
          <Panel title="Upcoming Autopay" subtitle="Confirm when it clears" icon="refresh" accent="purple" scroll>
            {autopay.length === 0 ? <EmptyState icon="refresh" title="Nothing scheduled" /> : null}
            {autopay.map((occurrence) => (
              <div key={`${occurrence.bill.id}:auto`} className="row-item">
                <span className="row-item__time" style={{ minWidth: 46 }}>
                  {relativeDay(occurrence.dueDate, today)}
                </span>
                <div className="row-item__main">
                  <div className="row-item__title">{occurrence.bill.name}</div>
                  <div className="row-item__meta">{cents(occurrence.bill.amountCents)}</div>
                </div>
                <button className="btn btn--sm" onClick={() => void markPaid(occurrence, 'confirmed')} disabled={readOnly} data-focusable>
                  Confirm
                </button>
              </div>
            ))}
          </Panel>

          <Panel title="Alerts" subtitle="Important bill & budget notices" icon="bell" accent="amber" scroll>
            {(data?.summary.overdueCount ?? 0) > 0 ? (
              <div className="banner banner--danger">
                <Icon name="alert" size={15} /> {data?.summary.overdueCount} overdue bill
                {(data?.summary.overdueCount ?? 0) === 1 ? '' : 's'} — confirm the payment or reschedule.
              </div>
            ) : null}
            {data?.summary.totalBudgetCents && budgetRemaining < 0 ? (
              <div className="banner banner--warn">
                <Icon name="alert" size={15} /> You are {cents(Math.abs(budgetRemaining))} over this month's budget.
              </div>
            ) : null}
            {(data?.summary.overdueCount ?? 0) === 0 && (budgetRemaining >= 0 || !data?.summary.totalBudgetCents) ? (
              <div className="banner banner--ok">
                <Icon name="check" size={15} /> Everything looks on track for {monthLabel(month)}.
              </div>
            ) : null}
            <div className="section-title">Recent payments</div>
            {occurrences
              .filter((o) => o.payment?.status === 'confirmed')
              .slice(0, 4)
              .map((o) => (
                <div key={`${o.bill.id}:paid`} className="row-item" style={{ padding: '6px 8px' }}>
                  <Icon name="check" size={14} />
                  <div className="row-item__main">
                    <div className="row-item__title" style={{ fontSize: 12.5 }}>
                      {o.bill.name}
                    </div>
                    <div className="row-item__meta">{o.payment?.paidAt ? relativeDay(o.payment.paidAt.slice(0, 10), today) : ''}</div>
                  </div>
                  <span className="num" style={{ fontSize: 12.5 }}>
                    {cents(o.payment?.amountCents ?? 0)}
                  </span>
                </div>
              ))}
          </Panel>
        </div>
      </div>

      <div className="action-bar">
        <button className="action-bar__btn action-bar__btn--blue" onClick={() => setAddOpen(true)} disabled={readOnly} data-focusable>
          <Icon name="plus" size={20} /> Add Bill
        </button>
        <button
          className="action-bar__btn action-bar__btn--green"
          onClick={() => {
            const next = unpaid[0];
            if (next) void markPaid(next, 'confirmed');
            else notify('Everything in this month is already paid', 'info');
          }}
          disabled={readOnly}
          data-focusable
        >
          <Icon name="check" size={20} /> Mark Paid
        </button>
        <button
          className="action-bar__btn action-bar__btn--purple"
          onClick={() => {
            const draft: Record<string, string> = {};
            for (const budget of data?.budgets ?? []) draft[budget.category] = String(budget.monthlyLimitCents / 100);
            setBudgetDraft(draft);
            setBudgetOpen(true);
          }}
          disabled={readOnly}
          data-focusable
        >
          <Icon name="wallet" size={20} /> Open Budget
        </button>
      </div>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add a bill"
        icon="receipt"
        footer={
          <>
            <div className="spacer" />
            <button className="btn btn--ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </button>
            <button className="btn btn--primary" onClick={() => void saveBill()} data-focusable>
              Add bill
            </button>
          </>
        }
      >
        <div className="form-grid">
          <Field label="Bill name">
            <input className="input" value={billForm.name} onChange={(e) => setBillForm({ ...billForm, name: e.target.value })} placeholder="Internet" autoFocus />
          </Field>
          <Field label="Provider">
            <input className="input" value={billForm.provider} onChange={(e) => setBillForm({ ...billForm, provider: e.target.value })} placeholder="Xfinity" />
          </Field>
          <Field label="Amount" hint="Dollars, e.g. 79.99">
            <input className="input" value={billForm.amount} onChange={(e) => setBillForm({ ...billForm, amount: e.target.value })} inputMode="decimal" placeholder="79.99" />
          </Field>
          <Field label="Category">
            <select className="select" value={billForm.category} onChange={(e) => setBillForm({ ...billForm, category: e.target.value })}>
              {(data?.categories ?? ['Utilities', 'Housing', 'Insurance', 'Subscriptions', 'Other']).map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Repeats">
            <select className="select" value={billForm.recurrence} onChange={(e) => setBillForm({ ...billForm, recurrence: e.target.value })}>
              <option value="MONTHLY">Monthly</option>
              <option value="QUARTERLY">Quarterly</option>
              <option value="ANNUAL">Annually</option>
              <option value="WEEKLY">Weekly</option>
              <option value="ONCE">One time</option>
            </select>
          </Field>
          <Field label="Next due date">
            <input className="input" type="date" value={billForm.dueDate} onChange={(e) => setBillForm({ ...billForm, dueDate: e.target.value })} />
          </Field>
          <div className="field form-grid--full">
            <div className="row gap-10">
              <button
                type="button"
                className={`switch ${billForm.autopay ? 'switch--on' : ''}`}
                onClick={() => setBillForm({ ...billForm, autopay: !billForm.autopay })}
                aria-label="Autopay"
                data-focusable
              />
              <div>
                <div className="setting-row__title">Scheduled autopay</div>
                <div className="setting-row__desc">
                  Marks the bill as automatically paid, but it still needs a payment confirmation each month.
                </div>
              </div>
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={budgetOpen}
        onClose={() => setBudgetOpen(false)}
        title="Monthly budgets"
        icon="wallet"
        footer={
          <>
            <div className="spacer" />
            <button className="btn btn--ghost" onClick={() => setBudgetOpen(false)}>
              Cancel
            </button>
            <button className="btn btn--primary" onClick={() => void saveBudgets()} data-focusable>
              Save budgets
            </button>
          </>
        }
      >
        <p className="muted" style={{ fontSize: 12.5 }}>
          Set a monthly limit for each category. Bills plus manually recorded expenses count against it. Leave blank to remove.
        </p>
        <div className="form-grid">
          {(data?.categories ?? ['Utilities', 'Housing', 'Insurance', 'Subscriptions']).map((category) => (
            <Field key={category} label={category}>
              <input
                className="input"
                inputMode="decimal"
                placeholder="0"
                value={budgetDraft[category] ?? ''}
                onChange={(e) => setBudgetDraft({ ...budgetDraft, [category]: e.target.value })}
              />
            </Field>
          ))}
        </div>
      </Modal>
    </div>
  );
}

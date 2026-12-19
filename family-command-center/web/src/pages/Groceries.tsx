import { IngredientReview } from '../components/IngredientReview.js';
import { MealPlanner } from '../components/MealPlanner.js';
import '../styles/meal-planning.css';
import { Link, useSearchParams } from 'react-router-dom';
import { useEffect, useMemo, useState } from 'react';
import type { GroceryItem, GroceryList, InventoryItem, MealPlanEntry } from '../../../shared/types.js';
import type { RecipeCollection } from '../../../shared/recipes.js';
import { api } from '../lib/api.js';
import { useApp, useResource } from '../lib/store.js';
import { Avatar, EmptyState, Field, Modal, Page, Panel, Stat } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { addDays, cents, percent, startOfWeekDate, todayIn, weekdayShort } from '../lib/format.js';
import { isModuleAvailable } from '../../../shared/modules.js';
import { viewerModuleTarget } from '../lib/modules.js';

interface GroceriesResponse {
  lists: GroceryList[];
  listId: string | null;
  items: GroceryItem[];
  grouped: { name: string; items: GroceryItem[] }[];
  recent: GroceryItem[];
  inventory: InventoryItem[];
  suggested: InventoryItem[];
  mealPlan: { id: string; weekStart: string; entries: MealPlanEntry[] };
  totals: { total: number; done: number; estimatedCents: number };
}

const CATEGORIES = [
  'Produce',
  'Dairy & Refrigerated',
  'Meat & Seafood',
  'Bakery',
  'Pantry',
  'Frozen',
  'Household',
  'Health & Beauty',
  'Other',
];

export function GroceriesPage({ tv }: { tv: boolean }) {
  const { mutate, notify, can, profiles, timezone, readOnly, settings, bootstrap } = useApp();
  const today = todayIn(timezone);
  const moduleTarget = viewerModuleTarget(bootstrap);
  const showMeals = isModuleAvailable(settings, 'meals', moduleTarget);
  const showPantry = isModuleAvailable(settings, 'pantry', moduleTarget);
  const showCookbook = isModuleAvailable(settings, 'cookbook', moduleTarget);
  const [params] = useSearchParams();
  const requestedWeek = params.get('week') ?? '';
  const weekAnchor = /^\d{4}-\d{2}-\d{2}$/.test(requestedWeek) && !Number.isNaN(Date.parse(requestedWeek)) ? requestedWeek : today;
  const [listId, setListId] = useState<string | null>(null);
  const [weekOffset, setWeekOffset] = useState(0);
  const firstDay = settings?.weekStartsOn ?? 0;
  const weekStart = startOfWeekDate(addDays(weekAnchor, weekOffset * 7), firstDay);
  const [quickName, setQuickName] = useState('');
  const [quickCategory, setQuickCategory] = useState('Other');
  const [addOpen, setAddOpen] = useState(false);
  const [detail, setDetail] = useState<{ name: string; category: string; quantity: string; note: string }>({
    name: '',
    category: 'Other',
    quantity: '',
    note: '',
  });
  const [shopping, setShopping] = useState(false);
  const [mealOpen, setMealOpen] = useState(false);
  const [editingMeal, setEditingMeal] = useState<MealPlanEntry | undefined>();
  const [shoppingMeal, setShoppingMeal] = useState<MealPlanEntry | null>(null);
  const [recipeOpen, setRecipeOpen] = useState(false);
  const [recipeQuery, setRecipeQuery] = useState('');
  const [recipeResults, setRecipeResults] = useState<RecipeCollection | null>(null);
  const [recipeLoading, setRecipeLoading] = useState(false);
  const [recipeError, setRecipeError] = useState('');
  const [shoppingRecipe, setShoppingRecipe] = useState<{ recipeId: string; version: number } | null>(null);
  const [listModal, setListModal] = useState(false);
  const [newList, setNewList] = useState({ name: '', store: '' });

  const query = `/api/groceries?week=${weekStart}${listId ? `&listId=${listId}` : ''}`;
  const { data, loading, refresh } = useResource<GroceriesResponse>(query, [listId, weekStart], {
    scopes: ['groceries', 'dashboard'],
  });

  const totals = data?.totals ?? { total: 0, done: 0, estimatedCents: 0 };
  const activeList = data?.lists.find((list) => list.id === (listId ?? data?.listId));
  const remaining = (data?.items ?? []).filter((item) => !item.done);

  const addItem = async (name: string, category: string, quantity?: string, note?: string) => {
    if (readOnly) {
      notify('TV mode is view-only. Edit the shopping list from a phone or computer.', 'info');
      return;
    }
    if (!name.trim()) return;
    await mutate(
      'POST',
      '/api/groceries/items',
      { name: name.trim(), category, quantity: quantity || null, note: note || null, listId: listId ?? data?.listId },
      { offline: true, label: name },
    );
    await refresh();
  };

  const toggle = async (item: GroceryItem) => {
    if (readOnly) {
      notify('TV mode is view-only. Check items off from a phone or computer.', 'info');
      return;
    }
    await mutate('POST', `/api/groceries/items/${item.id}/toggle`, { done: !item.done }, { offline: true, label: item.name });
    await refresh();
  };

  const removeItem = async (item: GroceryItem) => {
    if (readOnly) {
      notify('TV mode is view-only. Edit the shopping list from a phone or computer.', 'info');
      return;
    }
    if (!can('edit_groceries')) return;
    if (!window.confirm(`Delete “${item.name}” from the shopping list?`)) return;
    try {
      await mutate('DELETE', `/api/groceries/items/${item.id}`);
    } catch {
      return;
    }
    await refresh();
  };

  /**
   * Remove a custom list and the items on it.
   *
   * The household list stays, and the server keeps at least one list. If the
   * deleted list was the one on screen, the page falls back to the household list.
   */
  const removeList = async (list: GroceryList) => {
    if (readOnly) {
      notify('TV mode is view-only. Change shopping lists from a phone or computer.', 'info');
      return;
    }
    if (!window.confirm(`Delete the list “${list.name}”? The items on it are deleted too.`)) return;
    await mutate('DELETE', `/api/groceries/lists/${list.id}`);
    if ((listId ?? data?.listId) === list.id) setListId(null);
    await refresh();
  };

  useEffect(() => {
    if (!recipeOpen || !showCookbook) return;
    let active = true;
    setRecipeLoading(true);
    setRecipeError('');
    const timer = setTimeout(() => {
      const search = recipeQuery.trim();
      void api.get<RecipeCollection>(`/api/recipes?limit=48${search ? `&q=${encodeURIComponent(search)}` : ''}`)
        .then((result) => { if (active) setRecipeResults(result); })
        .catch((failure) => { if (active) setRecipeError((failure as Error).message); })
        .finally(() => { if (active) setRecipeLoading(false); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [recipeOpen, recipeQuery, showCookbook]);

  const mealDays = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)), [weekStart]);
  const entriesByDay = useMemo(() => {
    const map = new Map<string, MealPlanEntry[]>();
    for (const entry of data?.mealPlan.entries ?? []) {
      const list = map.get(entry.date) ?? [];
      list.push(entry);
      map.set(entry.date, list);
    }
    return map;
  }, [data]);


  return (
    <div className="page">
      <Page
        title="Groceries"
        subtitle="One shared list for the whole household"
        icon="cart"
        help="groceries"
        actions={
          <div className="chip-row">
            <button className="chip" onClick={() => setListModal(true)} disabled={readOnly} data-focusable>
              <Icon name="plus" size={13} /> New list
            </button>
            <button className="btn btn--sm btn--primary" onClick={() => setAddOpen(true)} data-focusable disabled={readOnly || !can('edit_groceries')}>
              <Icon name="plus" size={14} /> Add item
            </button>
          </div>
        }
      />

      <div className="stat-row">
        <Stat icon="cart" accent="blue" label="Total items" value={totals.total} sub={`${data?.lists.length ?? 0} lists`} />
        <Stat
          icon="check"
          accent="green"
          label="Checked off"
          value={`${totals.done} of ${totals.total}`}
          sub={`${percent(totals.done, totals.total)}% complete`}
          progress={percent(totals.done, totals.total)}
        />
        <Stat icon="wallet" accent="purple" label="Estimated spend" value={cents(totals.estimatedCents)} sub="From item estimates" />
        <Stat
          icon="package"
          accent="amber"
          label="Stores"
          value={data?.lists.filter((l) => l.store).length ?? 0}
          sub={(data?.lists ?? [])
            .map((l) => l.store)
            .filter(Boolean)
            .slice(0, 3)
            .join(', ') || 'No stores set'}
        />
      </div>

      <div className="three-col">
        <Panel title="Lists" subtitle="Pick what you're shopping" icon="list" accent="blue" scroll>
          {(data?.lists ?? []).map((list) => {
            const isActive = (listId ?? data?.listId) === list.id;
            // The household list stays, and the server keeps at least one list.
            const canDelete = !list.isDefault && (data?.lists.length ?? 0) > 1 && !readOnly && can('edit_groceries');
            return (
              <div key={list.id} className="list-row">
                <button
                  className={`row-item row-item--selectable ${isActive ? 'row-item--active' : ''}`}
                  onClick={() => setListId(list.id)}
                  data-focusable
                >
                  <span className="panel__icon">
                    <Icon name={list.isDefault ? 'cart' : 'tag'} size={15} />
                  </span>
                  <div className="row-item__main">
                    <div className="row-item__title">{list.name}</div>
                    <div className="row-item__meta">{list.store ?? (list.isDefault ? 'Household list' : 'Custom list')}</div>
                  </div>
                  <Icon name="chevronRight" size={14} />
                </button>
                {canDelete ? (
                  <button
                    className="btn btn--icon btn--sm btn--ghost"
                    onClick={() => void removeList(list)}
                    title={`Delete ${list.name}`}
                    aria-label={`Delete the list ${list.name}`}
                    data-focusable
                  >
                    <Icon name="trash" size={14} />
                  </button>
                ) : null}
              </div>
            );
          })}

          <div className="section-title">Recently added</div>
          {(data?.recent ?? []).slice(0, 6).map((item) => {
            const owner = profiles.find((p) => p.id === item.addedBy);
            return (
              <div key={item.id} className="grocery-item">
                <Avatar profile={owner} size="sm" />
                <span className="ellipsis" style={{ fontSize: 12.5 }}>
                  {item.name}
                </span>
                <span className="grocery-item__qty">{item.done ? 'bought' : 'on list'}</span>
              </div>
            );
          })}
          {(data?.recent ?? []).length === 0 ? <EmptyState icon="clock" title="Nothing bought yet" /> : null}
        </Panel>

        <Panel
          title={activeList?.name ?? 'Shopping list'}
          subtitle={`${remaining.length} remaining · ${totals.done} done`}
          icon="cart"
          accent="purple"
          action={can('edit_groceries') && can('view_recipes') && showCookbook ? (
            <button
              className="btn btn--sm"
              disabled={readOnly}
              onClick={() => { setRecipeQuery(''); setRecipeResults(null); setRecipeError(''); setRecipeOpen(true); }}
              data-focusable
            >
              <Icon name="utensils" size={14} /> Add recipe ingredients
            </button>
          ) : undefined}
          flush
          scroll
          tall
          foot={
            <div className="row gap-8">
              <input
                className="input"
                style={{ height: 36 }}
                placeholder="Add an item…"
                value={quickName}
                onChange={(e) => setQuickName(e.target.value)}
                disabled={readOnly || !can('edit_groceries')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    void addItem(quickName, quickCategory);
                    setQuickName('');
                  }
                }}
                data-focusable
              />
              <select
                className="select"
                style={{ width: 150, height: 36, fontSize: 12 }}
                value={quickCategory}
                onChange={(e) => setQuickCategory(e.target.value)}
                disabled={readOnly || !can('edit_groceries')}
                data-focusable
              >
                {CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
              <button
                className="btn btn--primary btn--sm"
                onClick={() => {
                  void addItem(quickName, quickCategory);
                  setQuickName('');
                }}
                disabled={!quickName.trim() || !can('edit_groceries') || readOnly}
                data-focusable
              >
                <Icon name="plus" size={14} />
              </button>
            </div>
          }
        >
          <div style={{ padding: '8px 10px 0' }}>
            {loading && !data ? <div className="skeleton" style={{ height: 160 }} /> : null}
            {(data?.grouped ?? []).map((group) => (
              <div key={group.name} className="grocery-group">
                <div className="grocery-group__head">
                  <Icon name="tag" size={13} /> {group.name}
                  <span className="grocery-group__count">{group.items.filter((i) => !i.done).length} left</span>
                </div>
                {group.items.map((item) => {
                  const owner = profiles.find((p) => p.id === item.addedBy);
                  return (
                    <div key={item.id} className="grocery-item">
                      <button
                        className={`checkbox ${item.done ? 'checkbox--checked' : ''}`}
                        onClick={() => void toggle(item)}
                        aria-label={`Toggle ${item.name}`}
                        disabled={readOnly}
                        data-focusable
                      >
                        {item.done ? <Icon name="check" size={13} /> : null}
                      </button>
                      <span className={item.done ? 'line-through' : ''}>{item.name}</span>
                      <span className="grocery-item__qty">{[item.quantity, item.unit].filter(Boolean).join(' ')}</span>
                      <span title={`Added by ${owner?.displayName ?? 'someone'}`}>
                        <Avatar profile={owner} size="sm" />
                      </span>
                      {can('edit_groceries') && !readOnly ? (
                        <button
                          className="btn btn--icon btn--sm btn--ghost"
                          onClick={() => void removeItem(item)}
                          title={`Delete ${item.name}`}
                          aria-label={`Delete ${item.name}`}
                          data-focusable
                        >
                          <Icon name="trash" size={13} />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))}
            {(data?.items.length ?? 0) === 0 && !loading ? (
              <EmptyState icon="cart" title="The list is empty" hint="Add milk from your phone and it appears here instantly." />
            ) : null}
            {(data?.items.length ?? 0) > 0 ? (
              <button
                className="btn btn--sm btn--ghost"
                style={{ marginTop: 6 }}
                onClick={() => void mutate('POST', '/api/groceries/clear-completed', { listId: listId ?? data?.listId }).then(refresh)}
                disabled={readOnly}
                data-focusable
              >
                <Icon name="trash" size={13} /> Clear completed
              </button>
            ) : null}
          </div>
        </Panel>

        <div className="stack gap-12">
          {showMeals ? (
          <Panel
            title="Meal plan"
            subtitle={`Week of ${weekStart}`}
            icon="utensils"
            accent="purple"
            action={
              <div className="row gap-6">
                {showCookbook && can('view_recipes') ? <Link className="btn btn--sm" to="/cookbook">Cookbook</Link> : null}
                <button className="btn btn--icon btn--sm" onClick={() => setWeekOffset(weekOffset - 1)} aria-label="Previous week" data-focusable>
                  <Icon name="chevronLeft" size={14} />
                </button>
                <button className="btn btn--icon btn--sm" onClick={() => setWeekOffset(weekOffset + 1)} aria-label="Next week" data-focusable>
                  <Icon name="chevronRight" size={14} />
                </button>
              </div>
            }
            foot={
              <button className="btn btn--sm btn--block" onClick={() => { setEditingMeal(undefined); setMealOpen(true); }} disabled={readOnly || !can('edit_groceries')} data-focusable>
                <Icon name="plus" size={14} /> Plan a meal
              </button>
            }
          >
            {mealDays.map((date) => {
              const entries = entriesByDay.get(date) ?? [];
              return (
                <div key={date} className="meal-plan-day">
                  <span className="meal-plan-day__date" title={date}>
                    {weekdayShort(date)}<small>{date.slice(5).replace('-', '/')}</small>
                  </span>
                  <div className="row-item__main">
                    {entries.length ? entries.map((entry) => <div key={entry.id} className="meal-plan-entry">
                      <button className="btn btn--ghost meal-plan-entry__open" disabled={entry.hasRecipe && (!can('view_recipes') || !showCookbook)} onClick={() => { setEditingMeal(entry); setMealOpen(true); }}>
                        <strong>{entry.title}</strong><small>{entry.mealType}{entry.servings ? ` · ${entry.servings} servings` : ''}{entry.assignedTo ? ` · ${profiles.find((p) => p.id === entry.assignedTo)?.displayName ?? 'Household cook'}` : ''}</small>
                      </button>
                      {can('edit_groceries') && (!entry.hasRecipe || (can('view_recipes') && showCookbook)) && !readOnly ? <button className="btn btn--icon btn--sm btn--ghost" title={`Review ingredients for ${entry.title}`} aria-label={`Review ingredients for ${entry.title}`} onClick={() => setShoppingMeal(entry)}><Icon name="cart" size={14} /></button> : null}
                    </div>) : <span className="muted">—</span>}
                  </div>
                </div>
              );
            })}
          </Panel>
          ) : null}

          {showPantry ? (
          <Panel title="Low-stock suggestions" subtitle="From household inventory" icon="package" accent="amber" scroll>
            {(data?.suggested ?? []).length === 0 ? (
              <EmptyState icon="package" title="Nothing running low" hint="Mark items low in inventory to see them here." />
            ) : null}
            {(data?.suggested ?? []).map((item) => (
              <div key={item.id} className="row-item">
                <div className="row-item__main">
                  <div className="row-item__title">{item.name}</div>
                  <div className="row-item__meta">{item.location ?? 'Household'}</div>
                </div>
                <button
                  className="btn btn--sm"
                  onClick={() => void mutate('POST', `/api/inventory/${item.id}/shopping`).then(refresh)}
                  disabled={readOnly}
                  data-focusable
                >
                  Add
                </button>
              </div>
            ))}
          </Panel>
          ) : null}
        </div>
      </div>

      <div className="action-bar">
        <button className="action-bar__btn action-bar__btn--blue" onClick={() => setAddOpen(true)} disabled={readOnly} data-focusable>
          <Icon name="plus" size={20} /> Add Item
        </button>
        {showMeals ? (
          <button
            className="action-bar__btn action-bar__btn--green"
            onClick={() => {
              setWeekOffset(0);
              setMealOpen(true);
            }}
            disabled={readOnly}
            data-focusable
          >
            <Icon name="utensils" size={20} /> Open Meal Plan
          </button>
        ) : null}
        <button className="action-bar__btn action-bar__btn--purple" onClick={() => setShopping(true)} data-focusable>
          <Icon name="cart" size={20} /> Start Shopping
        </button>
      </div>

      {/* Detailed add dialog */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add to the list"
        icon="cart"
        footer={
          <>
            <div className="spacer" />
            <button className="btn btn--ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </button>
            <button
              className="btn btn--primary"
              onClick={() => {
                void addItem(detail.name, detail.category, detail.quantity, detail.note);
                setDetail({ name: '', category: 'Other', quantity: '', note: '' });
                setAddOpen(false);
              }}
              disabled={!detail.name.trim()}
              data-focusable
            >
              Add item
            </button>
          </>
        }
      >
        <div className="form-grid">
          <Field label="Item" full>
            <input className="input" value={detail.name} onChange={(e) => setDetail({ ...detail, name: e.target.value })} autoFocus placeholder="Milk" />
          </Field>
          <Field label="Category">
            <select className="select" value={detail.category} onChange={(e) => setDetail({ ...detail, category: e.target.value })}>
              {CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Quantity">
            <input className="input" value={detail.quantity} onChange={(e) => setDetail({ ...detail, quantity: e.target.value })} placeholder="1 gal" />
          </Field>
          <Field label="Note" full>
            <input className="input" value={detail.note} onChange={(e) => setDetail({ ...detail, note: e.target.value })} placeholder="The oat one" />
          </Field>
        </div>
      </Modal>

      {/* New list */}
      <Modal
        open={listModal}
        onClose={() => setListModal(false)}
        title="New shopping list"
        icon="list"
        footer={
          <>
            <div className="spacer" />
            <button className="btn btn--ghost" onClick={() => setListModal(false)}>
              Cancel
            </button>
            <button
              className="btn btn--primary"
              disabled={!newList.name.trim()}
              onClick={() => {
                void mutate('POST', '/api/groceries/lists', { name: newList.name, store: newList.store || null }).then(() => {
                  setNewList({ name: '', store: '' });
                  setListModal(false);
                  void refresh();
                });
              }}
              data-focusable
            >
              Create list
            </button>
          </>
        }
      >
        <div className="form-grid">
          <Field label="List name">
            <input className="input" value={newList.name} onChange={(e) => setNewList({ ...newList, name: e.target.value })} placeholder="Costco Run" autoFocus />
          </Field>
          <Field label="Store (optional)">
            <input className="input" value={newList.store} onChange={(e) => setNewList({ ...newList, store: e.target.value })} placeholder="Costco" />
          </Field>
        </div>
      </Modal>

      {/* Recipe ingredients onto the list */}
      <Modal open={showCookbook && recipeOpen} onClose={() => setRecipeOpen(false)} title="Add a recipe’s ingredients" icon="utensils" footer={
        <>
          <div className="spacer" />
          <button className="btn btn--ghost" onClick={() => setRecipeOpen(false)}>Cancel</button>
        </>
      }>
        <Field label="Find a recipe" full>
          <input className="input" type="search" value={recipeQuery} maxLength={120} autoFocus
            placeholder="Search the cookbook" onChange={(e) => setRecipeQuery(e.target.value)} />
        </Field>
        <p className="muted">
          Choose a recipe, then review the amounts and pick the list before anything is added.
        </p>
        {recipeLoading ? <p role="status">Reading recipes…</p> : null}
        {recipeError ? <p role="alert">{recipeError}</p> : null}
        {!recipeLoading && !recipeError && (recipeResults?.recipes.length ?? 0) === 0 ? (
          <EmptyState icon="utensils" title="No recipes found" hint={recipeQuery.trim() ? 'Try another search.' : 'Save a recipe in the Cookbook first.'} />
        ) : null}
        <div className="stack gap-6" style={{ marginTop: 12 }}>
          {(recipeResults?.recipes ?? []).map((item) => (
            <button
              key={item.id}
              className="btn btn--ghost"
              style={{ justifyContent: 'space-between', textAlign: 'left' }}
              onClick={() => { setRecipeOpen(false); setShoppingRecipe({ recipeId: item.id, version: item.version }); }}
              data-focusable
            >
              <span>{item.title}</span>
              <span className="muted" style={{ fontSize: 12 }}>{item.servings ? `${item.servings} servings` : ''}</span>
            </button>
          ))}
        </div>
      </Modal>

      {showMeals && mealOpen ? <MealPlanner entry={editingMeal} onClose={() => setMealOpen(false)} onSaved={(date) => {
        setWeekOffset(Math.round((Date.parse(startOfWeekDate(date, firstDay)) - Date.parse(startOfWeekDate(weekAnchor, firstDay))) / 604800000));
        void refresh();
      }} /> : null}
      {showMeals && shoppingMeal ? <IngredientReview source={{ mealId: shoppingMeal.id, version: shoppingMeal.version }} onClose={() => setShoppingMeal(null)} onSaved={() => { void refresh(); }} /> : null}
      {showCookbook && shoppingRecipe ? <IngredientReview source={shoppingRecipe} onClose={() => setShoppingRecipe(null)} onSaved={() => { void refresh(); }} /> : null}

      {/* Shopping mode */}
      {shopping ? (
        <div className="shopping-mode" role="dialog" aria-label="Shopping mode">
          <div className="shopping-mode__head">
            <span className="brand__mark" style={{ width: 38, height: 38, borderRadius: 11 }}>
              <Icon name="cart" size={20} />
            </span>
            <div>
              <div style={{ fontWeight: 750, fontSize: 17 }}>{activeList?.name ?? 'Shopping'}</div>
              <div className="muted" style={{ fontSize: 12 }}>
                {remaining.length} left · tap items as you put them in the cart
              </div>
            </div>
            <div className="spacer" />
            <button className="btn" onClick={() => setShopping(false)} data-focusable>
              <Icon name="x" size={15} /> Done
            </button>
          </div>
          <div className="shopping-mode__list">
            {[...(data?.items ?? [])]
              .sort((a, b) => Number(a.done) - Number(b.done))
              .map((item) => (
                <button
                  key={item.id}
                  className={`shopping-mode__item ${item.done ? 'shopping-mode__item--done' : ''}`}
                  onClick={() => void toggle(item)}
                  data-focusable
                >
                  <span className={`shopping-mode__check ${item.done ? 'checkbox--checked' : ''}`}>
                    {item.done ? <Icon name="check" size={17} /> : null}
                  </span>
                  <span className={item.done ? 'line-through' : ''}>{item.name}</span>
                  <span className="spacer" />
                  <span className="muted" style={{ fontSize: 13 }}>
                    {[item.quantity, item.unit].filter(Boolean).join(' ')}
                  </span>
                </button>
              ))}
            {(data?.items.length ?? 0) === 0 ? <EmptyState icon="cart" title="Nothing to buy" /> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

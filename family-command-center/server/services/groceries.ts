import { all, bool, get, parseJson, run } from '../db.js';
import type { GroceryItem, GroceryList, InventoryItem, MealPlanEntry } from '../../shared/types.js';
import { newId } from '../lib/ids.js';
import { nowIso } from '../lib/time.js';

export interface GroceryListRow {
  id: string;
  household_id: string;
  name: string;
  store: string | null;
  kind: 'shopping' | 'meal';
  is_default: number;
  sort_order: number;
  created_at: string;
}

export interface GroceryItemRow {
  id: string;
  list_id: string;
  household_id: string;
  name: string;
  category: string;
  quantity: string | null;
  unit: string | null;
  note: string | null;
  done: number;
  done_by: string | null;
  done_at: string | null;
  added_by: string;
  est_price_cents: number | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export const DEFAULT_CATEGORY_ORDER = [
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

export function toList(row: GroceryListRow): GroceryList {
  return {
    id: row.id,
    name: row.name,
    store: row.store,
    kind: row.kind,
    isDefault: bool(row.is_default),
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

export function toItem(row: GroceryItemRow): GroceryItem {
  return {
    id: row.id,
    listId: row.list_id,
    name: row.name,
    category: row.category,
    quantity: row.quantity,
    unit: row.unit,
    note: row.note,
    done: bool(row.done),
    doneBy: row.done_by,
    doneAt: row.done_at,
    addedBy: row.added_by,
    estPriceCents: row.est_price_cents,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  };
}

export function listLists(): GroceryList[] {
  return all<GroceryListRow>(
    'SELECT * FROM grocery_lists ORDER BY is_default DESC, sort_order, name',
  ).map(toList);
}

export function defaultList(): GroceryList | null {
  const row = get<GroceryListRow>(
    'SELECT * FROM grocery_lists ORDER BY is_default DESC, sort_order, created_at LIMIT 1',
  );
  return row ? toList(row) : null;
}

export function listItems(listId?: string): GroceryItem[] {
  const rows = listId
    ? all<GroceryItemRow>('SELECT * FROM grocery_items WHERE list_id = ? ORDER BY done, created_at', listId)
    : all<GroceryItemRow>('SELECT * FROM grocery_items ORDER BY done, created_at');
  return rows.map(toItem);
}

export function itemsGrouped(items: GroceryItem[]): { name: string; items: GroceryItem[] }[] {
  const groups = new Map<string, GroceryItem[]>();
  for (const item of items) {
    const list = groups.get(item.category) ?? [];
    list.push(item);
    groups.set(item.category, list);
  }
  return Array.from(groups.entries())
    .map(([name, list]) => ({ name, items: list }))
    .sort((a, b) => {
      const ai = DEFAULT_CATEGORY_ORDER.indexOf(a.name);
      const bi = DEFAULT_CATEGORY_ORDER.indexOf(b.name);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi) || a.name.localeCompare(b.name);
    });
}

/** Merge an identical open item instead of creating a duplicate line. */
export function findOpenDuplicate(listId: string, name: string): GroceryItem | undefined {
  const row = get<GroceryItemRow>(
    'SELECT * FROM grocery_items WHERE list_id = ? AND done = 0 AND LOWER(name) = LOWER(?) LIMIT 1',
    listId,
    name.trim(),
  );
  return row ? toItem(row) : undefined;
}

export function addItem(input: {
  listId: string;
  householdId: string;
  name: string;
  category?: string;
  quantity?: string | null;
  unit?: string | null;
  note?: string | null;
  addedBy: string;
  estPriceCents?: number | null;
}): { item: GroceryItem; merged: boolean } {
  const existing = findOpenDuplicate(input.listId, input.name);
  if (existing) {
    const quantity = input.quantity ?? existing.quantity;
    run(
      'UPDATE grocery_items SET quantity = ?, note = COALESCE(?, note), updated_at = ?, version = version + 1 WHERE id = ?',
      quantity,
      input.note ?? null,
      nowIso(),
      existing.id,
    );
    const row = get<GroceryItemRow>('SELECT * FROM grocery_items WHERE id = ?', existing.id)!;
    return { item: toItem(row), merged: true };
  }
  const id = newId('grc');
  const now = nowIso();
  run(
    `INSERT INTO grocery_items
       (id, list_id, household_id, name, category, quantity, unit, note, done, added_by, est_price_cents, created_at, updated_at, version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 1)`,
    id,
    input.listId,
    input.householdId,
    input.name.trim(),
    input.category ?? 'Other',
    input.quantity ?? null,
    input.unit ?? null,
    input.note ?? null,
    input.addedBy,
    input.estPriceCents ?? null,
    now,
    now,
  );
  const row = get<GroceryItemRow>('SELECT * FROM grocery_items WHERE id = ?', id)!;
  return { item: toItem(row), merged: false };
}

export function setItemDone(id: string, done: boolean, profileId: string): void {
  run(
    'UPDATE grocery_items SET done = ?, done_by = ?, done_at = ?, updated_at = ?, version = version + 1 WHERE id = ?',
    done ? 1 : 0,
    done ? profileId : null,
    done ? nowIso() : null,
    nowIso(),
    id,
  );
}

export function recentItems(limit = 12): GroceryItem[] {
  return all<GroceryItemRow>(
    `SELECT * FROM grocery_items WHERE done = 1 ORDER BY done_at DESC LIMIT ?`,
    limit,
  ).map(toItem);
}

/* ------------------------------- inventory -------------------------------- */

export function listInventory(): InventoryItem[] {
  return all<{
    id: string;
    name: string;
    quantity: string | null;
    unit: string | null;
    location: string | null;
    low_stock: number;
    note: string | null;
    updated_at: string;
  }>('SELECT * FROM inventory_items ORDER BY name').map((row) => ({
    id: row.id,
    name: row.name,
    quantity: row.quantity,
    unit: row.unit,
    location: row.location,
    lowStock: bool(row.low_stock),
    note: row.note,
    updatedAt: row.updated_at,
  }));
}

/* ------------------------------- meal plans ------------------------------- */

export interface MealPlan {
  id: string;
  weekStart: string;
  entries: MealPlanEntry[];
}

export function getMealPlan(householdId: string, weekStart: string): MealPlan {
  let row = get<{ id: string; week_start: string }>(
    'SELECT id, week_start FROM meal_plans WHERE household_id = ? AND week_start = ?',
    householdId,
    weekStart,
  );
  if (!row) {
    const id = newId('mp');
    run(
      'INSERT INTO meal_plans (id, household_id, week_start, created_at) VALUES (?, ?, ?, ?)',
      id,
      householdId,
      weekStart,
      nowIso(),
    );
    row = { id, week_start: weekStart };
  }
  const entries = all<{
    id: string;
    plan_id: string;
    date: string;
    meal_type: MealPlanEntry['mealType'];
    title: string;
    notes: string | null;
    assigned_to: string | null;
    ingredients: string;
    recipe_snapshot: string | null;
    recipe_id: string | null;
    servings: number | null;
    version: number;
  }>('SELECT * FROM meal_entries WHERE plan_id = ? ORDER BY date, meal_type', row.id).map((e) => ({
    id: e.id,
    planId: e.plan_id,
    date: e.date,
    mealType: e.meal_type,
    title: e.title,
    notes: e.notes,
    assignedTo: e.assigned_to,
    ingredients: e.recipe_snapshot ? [] : parseJson<string[]>(e.ingredients, []),
    hasRecipe: !!e.recipe_snapshot,
    recipeId: e.recipe_id,
    servings: e.servings,
    version: e.version,
  }));
  return { id: row.id, weekStart: row.week_start, entries };
}

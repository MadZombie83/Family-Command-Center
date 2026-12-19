import { mealRow, mealSource, servingSchema, sourceSchema, transferIngredients, transferSchema } from '../services/meal-planning.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { all, get, run, tx } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import { isDateString, nowIso, startOfWeek } from '../lib/time.js';
import { assertSameOrigin, requireAuth, requirePermission } from '../auth/guards.js';
import { commit } from '../http/helpers.js';
import {
  addItem,
  defaultList,
  getMealPlan,
  itemsGrouped,
  listInventory,
  listItems,
  listLists,
  recentItems,
  setItemDone,
  toItem,
  type GroceryItemRow,
} from '../services/groceries.js';

/** Clear shopping-list links on trip packing rows before their item rows go away. */
function clearPackingLinks(where: string, ...params: unknown[]): number {
  return Number(run(
    `UPDATE trip_packing SET grocery_item_id = NULL, version = version + 1
     WHERE grocery_item_id IN (SELECT id FROM grocery_items WHERE ${where})`,
    ...params,
  ).changes ?? 0);
}

const itemSchema = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.string().max(60).optional(),
  quantity: z.string().max(40).nullable().optional(),
  unit: z.string().max(20).nullable().optional(),
  note: z.string().max(300).nullable().optional(),
  estPriceCents: z.number().int().min(0).max(1_000_000).nullable().optional(),
  listId: z.string().optional(),
});

export default async function groceryRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  app.get('/api/meals/:id/details', async (request) => {
    const ctx = requireAuth(request);
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const entry = mealRow(ctx.household.id, id);
    return mealSource(ctx.household.id, { mealId: id, version: entry.version }, () => requirePermission(ctx, 'view_recipes'));
  });
  app.post('/api/meal-ingredients/preview', async (request) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const source = sourceSchema.parse(request.body);
    return mealSource(ctx.household.id, source, () => requirePermission(ctx, 'view_recipes'));
  });
  app.post('/api/meal-ingredients/transfer', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const input = transferSchema.parse(request.body);
    const result = transferIngredients(ctx.household.id, ctx.profile.id, input, () => requirePermission(ctx, 'view_recipes'));
    commit(['groceries', 'dashboard'], ctx.profile.id);
    return result;
  });
  app.get('/api/groceries', async (request) => {
    const ctx = requireAuth(request);
    const q = z.object({ listId: z.string().optional(), week: z.string().optional() }).parse(request.query);
    const lists = listLists();
    const listId = q.listId ?? defaultList()?.id;
    const items = listId ? listItems(listId) : [];
    const weekStart = q.week && isDateString(q.week) ? startOfWeek(q.week, ctx.household.settings.weekStartsOn) : startOfWeek(todayIso(ctx.household.timezone), ctx.household.settings.weekStartsOn);
    return {
      lists,
      listId: listId ?? null,
      items,
      grouped: itemsGrouped(items),
      recent: recentItems(12),
      inventory: listInventory(),
      suggested: listInventory().filter((i) => i.lowStock),
      mealPlan: getMealPlan(ctx.household.id, weekStart),
      totals: {
        total: items.length,
        done: items.filter((i) => i.done).length,
        estimatedCents: items.reduce((sum, i) => sum + (i.estPriceCents ?? 0), 0),
      },
    };
  });

  /* --------------------------------- lists --------------------------------- */

  app.post('/api/groceries/lists', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const body = z
      .object({ name: z.string().trim().min(1).max(80), store: z.string().max(80).nullable().optional() })
      .parse(request.body);
    const id = newId('lst');
    run(
      `INSERT INTO grocery_lists (id, household_id, name, store, kind, is_default, sort_order, created_at)
       VALUES (?, ?, ?, ?, 'shopping', 0, (SELECT COUNT(*) FROM grocery_lists), ?)`,
      id,
      ctx.household.id,
      body.name,
      body.store ?? null,
      nowIso(),
    );
    commit(['groceries'], ctx.profile.id);
    reply.code(201);
    return { id };
  });

  app.patch('/api/groceries/lists/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        store: z.string().max(80).nullable().optional(),
        isDefault: z.boolean().optional(),
      })
      .parse(request.body);
    const existing = get<{ id: string; name: string; store: string | null }>(
      'SELECT id, name, store FROM grocery_lists WHERE id = ?',
      id,
    );
    if (!existing) throw ApiError.notFound('That list no longer exists');
    if (body.isDefault) run('UPDATE grocery_lists SET is_default = 0');
    run(
      'UPDATE grocery_lists SET name = ?, store = ?, is_default = COALESCE(?, is_default) WHERE id = ?',
      body.name ?? existing.name,
      body.store === undefined ? existing.store : body.store,
      body.isDefault === undefined ? null : body.isDefault ? 1 : 0,
      id,
    );
    commit(['groceries'], ctx.profile.id);
    return { ok: true };
  });

  app.delete('/api/groceries/lists/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const count = get<{ c: number }>('SELECT COUNT(*) AS c FROM grocery_lists');
    if ((count?.c ?? 0) <= 1) throw ApiError.badRequest('Keep at least one shopping list');
    const cleared = clearPackingLinks('list_id = ?', id);
    run('DELETE FROM grocery_lists WHERE id = ?', id);
    run('UPDATE grocery_lists SET is_default = 1 WHERE id = (SELECT id FROM grocery_lists ORDER BY sort_order LIMIT 1)');
    commit(cleared > 0 ? ['groceries', 'trips'] : ['groceries'], ctx.profile.id);
    return { ok: true };
  });

  /* --------------------------------- items --------------------------------- */

  app.post('/api/groceries/items', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const body = itemSchema.parse(request.body);
    const listId = body.listId ?? defaultList()?.id;
    if (!listId) throw ApiError.badRequest('Create a shopping list first');
    const { item, merged } = addItem({
      listId,
      householdId: ctx.household.id,
      name: body.name,
      category: body.category,
      quantity: body.quantity ?? null,
      unit: body.unit ?? null,
      note: body.note ?? null,
      estPriceCents: body.estPriceCents ?? null,
      addedBy: ctx.profile.id,
    });
    commit(['groceries', 'dashboard'], ctx.profile.id);
    reply.code(merged ? 200 : 201);
    return { item, merged };
  });

  app.patch('/api/groceries/items/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = itemSchema
      .partial()
      .extend({ done: z.boolean().optional(), version: z.number().int().optional() })
      .parse(request.body);
    const row = get<GroceryItemRow>('SELECT * FROM grocery_items WHERE id = ?', id);
    if (!row) throw ApiError.notFound('That item is no longer on the list');
    if (body.version != null && body.version !== row.version) {
      throw ApiError.conflict('This item changed on another device', toItem(row));
    }
    run(
      `UPDATE grocery_items SET name = ?, category = ?, quantity = ?, unit = ?, note = ?, est_price_cents = ?,
         done = ?, done_by = ?, done_at = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
      body.name ?? row.name,
      body.category ?? row.category,
      body.quantity === undefined ? row.quantity : body.quantity,
      body.unit === undefined ? row.unit : body.unit,
      body.note === undefined ? row.note : body.note,
      body.estPriceCents === undefined ? row.est_price_cents : body.estPriceCents,
      body.done === undefined ? row.done : body.done ? 1 : 0,
      body.done === undefined ? row.done_by : body.done ? ctx.profile.id : null,
      body.done === undefined ? row.done_at : body.done ? nowIso() : null,
      nowIso(),
      id,
    );
    commit(['groceries', 'dashboard'], ctx.profile.id);
    return { item: toItem(get<GroceryItemRow>('SELECT * FROM grocery_items WHERE id = ?', id)!) };
  });

  app.post('/api/groceries/items/:id/toggle', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = z.object({ done: z.boolean().optional(), version: z.number().int().optional() }).parse(request.body ?? {});
    const row = get<GroceryItemRow>('SELECT * FROM grocery_items WHERE id = ?', id);
    if (!row) throw ApiError.notFound('That item is no longer on the list');
    if (body.version != null && body.version !== row.version) {
      throw ApiError.conflict('This item changed on another device', toItem(row));
    }
    setItemDone(id, body.done ?? row.done === 0, ctx.profile.id);
    commit(['groceries', 'dashboard'], ctx.profile.id);
    return { item: toItem(get<GroceryItemRow>('SELECT * FROM grocery_items WHERE id = ?', id)!) };
  });

  app.delete('/api/groceries/items/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const cleared = clearPackingLinks('id = ?', id);
    run('DELETE FROM grocery_items WHERE id = ?', id);
    commit(cleared > 0 ? ['groceries', 'dashboard', 'trips'] : ['groceries', 'dashboard'], ctx.profile.id);
    return { ok: true };
  });

  app.post('/api/groceries/clear-completed', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const body = z.object({ listId: z.string().optional() }).parse(request.body ?? {});
    const listId = body.listId ?? defaultList()?.id;
    if (!listId) return { ok: true, removed: 0 };
    const cleared = clearPackingLinks('list_id = ? AND done = 1', listId);
    const removed = run('DELETE FROM grocery_items WHERE list_id = ? AND done = 1', listId).changes;
    commit(cleared > 0 ? ['groceries', 'dashboard', 'trips'] : ['groceries', 'dashboard'], ctx.profile.id);
    return { ok: true, removed };
  });

  /* -------------------------------- inventory ------------------------------ */

  app.get('/api/inventory', async (request) => {
    requireAuth(request);
    return { inventory: listInventory() };
  });

  app.post('/api/inventory', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const body = z
      .object({
        name: z.string().trim().min(1).max(120),
        quantity: z.string().max(40).nullable().optional(),
        unit: z.string().max(20).nullable().optional(),
        location: z.string().max(80).nullable().optional(),
        lowStock: z.boolean().optional(),
        note: z.string().max(300).nullable().optional(),
      })
      .parse(request.body);
    const id = newId('inv');
    run(
      `INSERT INTO inventory_items (id, household_id, name, quantity, unit, location, low_stock, note, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      ctx.household.id,
      body.name,
      body.quantity ?? null,
      body.unit ?? null,
      body.location ?? null,
      body.lowStock ? 1 : 0,
      body.note ?? null,
      nowIso(),
    );
    commit(['groceries'], ctx.profile.id);
    reply.code(201);
    return { id };
  });

  app.patch('/api/inventory/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        quantity: z.string().max(40).nullable().optional(),
        unit: z.string().max(20).nullable().optional(),
        location: z.string().max(80).nullable().optional(),
        lowStock: z.boolean().optional(),
        note: z.string().max(300).nullable().optional(),
      })
      .parse(request.body);
    const row = get<{
      id: string;
      name: string;
      quantity: string | null;
      unit: string | null;
      location: string | null;
      low_stock: number;
      note: string | null;
    }>('SELECT * FROM inventory_items WHERE id = ?', id);
    if (!row) throw ApiError.notFound('That inventory item does not exist');
    run(
      `UPDATE inventory_items SET name = ?, quantity = ?, unit = ?, location = ?, low_stock = ?, note = ?, updated_at = ? WHERE id = ?`,
      body.name ?? row.name,
      body.quantity === undefined ? row.quantity : body.quantity,
      body.unit === undefined ? row.unit : body.unit,
      body.location === undefined ? row.location : body.location,
      body.lowStock === undefined ? row.low_stock : body.lowStock ? 1 : 0,
      body.note === undefined ? row.note : body.note,
      nowIso(),
      id,
    );
    commit(['groceries'], ctx.profile.id);
    return { ok: true };
  });

  app.delete('/api/inventory/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    run('DELETE FROM inventory_items WHERE id = ?', id);
    commit(['groceries'], ctx.profile.id);
    return { ok: true };
  });

  /* ------------------------------- meal plans ------------------------------ */

  app.put('/api/meals', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const body = z.object({
      date: z.string().refine(isDateString),
      mealType: z.enum(['breakfast', 'lunch', 'dinner', 'snack']).default('dinner'),
      title: z.string().trim().min(1).max(200),
      notes: z.string().max(1000).nullable().optional(),
      assignedTo: z.string().nullable().optional(),
      ingredients: z.array(z.string().max(80)).max(40).optional(),
      id: z.string().optional(), version: z.number().int().positive().optional(),
      recipe: z.object({ id: z.string(), version: z.number().int().positive() }).optional(),
      baseServings: servingSchema.optional(), servings: servingSchema.optional(),
    }).parse(request.body);
    const weekStart = startOfWeek(body.date, ctx.household.settings.weekStartsOn);
    tx(() => {
      const plan = getMealPlan(ctx.household.id, weekStart);
      const existing = body.id ? mealRow(ctx.household.id, body.id) : null;
      if (existing && existing.version !== body.version) throw ApiError.conflict('This meal changed. Reopen it before editing.');
      if (body.assignedTo && !get('SELECT id FROM profiles WHERE id = ? AND household_id = ? AND active = 1', body.assignedTo, ctx.household.id)) {
        throw ApiError.badRequest('Choose an active household cook.');
      }
      const occupied = get<{ id: string }>('SELECT id FROM meal_entries WHERE plan_id = ? AND date = ? AND meal_type = ? AND id != ?', plan.id, body.date, body.mealType, body.id ?? '');
      if (occupied) throw ApiError.conflict('A meal is already planned for that time. Edit or remove it first.');
      let recipeId = existing?.recipe_id ?? null;
      let snapshot = existing?.recipe_snapshot ?? null;
      if (body.recipe) {
        const source = mealSource(ctx.household.id, { recipeId: body.recipe.id, version: body.recipe.version }, () => requirePermission(ctx, 'view_recipes'));
        recipeId = body.recipe.id;
        snapshot = JSON.stringify(source.recipe);
      } else if (snapshot) requirePermission(ctx, 'view_recipes');
      const baseServings = body.baseServings === undefined ? existing?.base_servings ?? null : body.baseServings;
      const servings = body.servings === undefined ? existing?.servings ?? null : body.servings;
      if ((baseServings === null) !== (servings === null)) throw ApiError.badRequest('Confirm both original and planned servings, or leave both blank.');
      const ingredients = snapshot ? '[]' : JSON.stringify(body.ingredients ?? []);
      if (existing) {
        run(`UPDATE meal_entries SET plan_id=?, date=?, meal_type=?, title=?, notes=?, assigned_to=?, ingredients=?, recipe_id=?, recipe_snapshot=?, base_servings=?, servings=?, version=version+1 WHERE id=?`,
          plan.id, body.date, body.mealType, body.title, body.notes ?? null, body.assignedTo ?? null, ingredients, recipeId, snapshot, baseServings, servings, existing.id);
      } else {
        run(`INSERT INTO meal_entries (id, plan_id, date, meal_type, title, notes, assigned_to, ingredients, recipe_id, recipe_snapshot, base_servings, servings, version)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)`, newId('me'), plan.id, body.date, body.mealType, body.title, body.notes ?? null, body.assignedTo ?? null, ingredients, recipeId, snapshot, baseServings, servings);
      }
    });
    commit(['groceries'], ctx.profile.id);
    return { plan: getMealPlan(ctx.household.id, weekStart) };
  });

  app.delete('/api/meals/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const entry = mealRow(ctx.household.id, id);
    const { version } = z.object({ version: z.coerce.number().int().positive() }).parse(request.query);
    if (entry.version !== version) throw ApiError.conflict('This meal changed. Reopen it before removing.');
    if (entry.recipe_snapshot) requirePermission(ctx, 'view_recipes');
    run('DELETE FROM meal_entries WHERE id = ?', id);
    commit(['groceries'], ctx.profile.id);
    return { ok: true };
  });

  /** Push a meal's ingredients (or one inventory item) onto the shopping list. */
  app.post('/api/meals/:id/shopping', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const entry = mealRow(ctx.household.id, id);
    if (entry.recipe_snapshot) {
      requirePermission(ctx, 'view_recipes');
      throw ApiError.badRequest('Review recipe ingredients before adding them to a shopping list.');
    }
    const listId = defaultList()?.id;
    if (!listId) throw ApiError.badRequest('Create a shopping list first');
    const ingredients = JSON.parse(entry.ingredients) as string[];
    let added = 0;
    tx(() => {
      for (const name of ingredients) {
        const { merged } = addItem({
          listId,
          householdId: ctx.household.id,
          name,
          category: 'Other',
          addedBy: ctx.profile.id,
        });
        if (!merged) added += 1;
      }
    });
    commit(['groceries', 'dashboard'], ctx.profile.id);
    return { ok: true, added };
  });

  app.post('/api/inventory/:id/shopping', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_groceries');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const item = get<{ name: string }>('SELECT name FROM inventory_items WHERE id = ?', id);
    if (!item) throw ApiError.notFound('That inventory item does not exist');
    const listId = defaultList()?.id;
    if (!listId) throw ApiError.badRequest('Create a shopping list first');
    const { item: created } = addItem({
      listId,
      householdId: ctx.household.id,
      name: item.name,
      category: 'Household',
      addedBy: ctx.profile.id,
    });
    commit(['groceries', 'dashboard'], ctx.profile.id);
    return { item: created };
  });
}

function todayIso(tz: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return parts;
}

export function allItemsFor(householdId: string) {
  return all<GroceryItemRow>('SELECT * FROM grocery_items WHERE household_id = ?', householdId);
}

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { get, run, tx } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import { nowIso } from '../lib/time.js';
import { getRecipe } from './recipes.js';
import type { IngredientSource, MealRecipe, MealSource } from '../../shared/meal-planning.js';
import { canonicalUnit, formatQuantity, quantityNumber } from '../../shared/meal-planning.js';
import type { GroceryItemRow } from './groceries.js';

export const servingSchema = z.number().positive().max(1000).nullable();
export const sourceSchema = z.union([
  z.object({ recipeId: z.string().min(1).max(60), version: z.number().int().positive() }).strict(),
  z.object({ mealId: z.string().min(1).max(60), version: z.number().int().positive() }).strict(),
]);
export interface MealRow {
  id: string; version: number; recipe_id: string | null; recipe_snapshot: string | null;
  ingredients: string; title: string; base_servings: number | null; servings: number | null;
}
export function mealRow(householdId: string, id: string): MealRow {
  const row = get<MealRow>(`SELECT e.* FROM meal_entries e JOIN meal_plans p ON p.id = e.plan_id
    WHERE e.id = ? AND p.household_id = ?`, id, householdId);
  if (!row) throw ApiError.notFound('That planned meal no longer exists.');
  return row;
}

export function mealSource(householdId: string, source: IngredientSource, canViewRecipes: () => void): MealSource {
  if ('recipeId' in source) {
    canViewRecipes();
    const recipe = getRecipe(householdId, source.recipeId);
    if (recipe.version !== source.version) throw ApiError.conflict('The recipe changed. Reopen it before continuing.');
    const { id, version, title, ingredients, instructions, servings, sourceUrl, sourceAttribution, notes } = recipe;
    return { recipe: { id, version, title, ingredients, instructions, servings, sourceUrl, sourceAttribution, notes },
      ingredients, title, version, baseServings: null, servings: null };
  }
  const entry = mealRow(householdId, source.mealId);
  // Authorize before returning snapshots, including after the original recipe was deleted.
  if (entry.recipe_snapshot) canViewRecipes();
  if (entry.version !== source.version) throw ApiError.conflict('This meal changed. Reopen it before continuing.');
  const recipe = entry.recipe_snapshot ? JSON.parse(entry.recipe_snapshot) as MealRecipe : null;
  return { recipe, ingredients: recipe?.ingredients ?? (JSON.parse(entry.ingredients) as string[]).map((name) => ({ name, quantity: '', unit: '' })),
    title: entry.title, version: entry.version, baseServings: entry.base_servings, servings: entry.servings };
}

export const transferSchema = z.object({
  source: sourceSchema,
  requestKey: z.string().min(8).max(120),
  listId: z.string().min(1).max(60),
  rows: z.array(z.object({
    name: z.string().trim().min(1).max(120), quantity: z.string().trim().max(40), unit: z.string().trim().max(20),
    mergeId: z.string().max(60).optional(), mergeVersion: z.number().int().positive().optional(),
  }).strict()).min(1).max(200),
}).strict();

export function transferIngredients(householdId: string, profileId: string, input: z.infer<typeof transferSchema>, authorize: () => void) {
  return tx(() => {
    const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const receipt = get<{ payload_hash: string; result: string; source: string }>(`SELECT payload_hash, result, source FROM ingredient_transfers
      WHERE household_id = ? AND profile_id = ? AND request_key = ?`, householdId, profileId, input.requestKey);
    if (receipt) {
      if ((JSON.parse(receipt.source) as { recipeRestricted: boolean }).recipeRestricted) authorize();
      if (receipt.payload_hash !== hash) throw ApiError.conflict('This shopping request was already used. Reopen the review.');
      return JSON.parse(receipt.result) as { added: number; merged: number };
    }
    const preview = mealSource(householdId, input.source, authorize);
    if (!get('SELECT id FROM grocery_lists WHERE id = ? AND household_id = ?', input.listId, householdId)) {
      throw ApiError.notFound('Choose an existing shopping list.');
    }
    let added = 0, merged = 0;
    for (const row of input.rows) {
      if (row.mergeId) {
        const existing = get<GroceryItemRow>('SELECT * FROM grocery_items WHERE id = ? AND list_id = ? AND household_id = ?', row.mergeId, input.listId, householdId);
        const left = quantityNumber(existing?.quantity ?? ''), right = quantityNumber(row.quantity);
        if (!existing || existing.done || existing.version !== row.mergeVersion ||
          existing.name.trim().toLowerCase() !== row.name.toLowerCase() ||
          canonicalUnit(existing.unit ?? '') !== canonicalUnit(row.unit) || left === null || right === null || left + right > 1_000_000) {
          throw ApiError.conflict('A shopping item changed or its amount cannot be combined. Reopen the review.');
        }
        run('UPDATE grocery_items SET quantity = ?, updated_at = ?, version = version + 1 WHERE id = ?', formatQuantity(left + right), nowIso(), existing.id);
        merged++;
      } else {
        const now = nowIso();
        run(`INSERT INTO grocery_items (id,list_id,household_id,name,category,quantity,unit,done,added_by,created_at,updated_at,version)
          VALUES (?,?,?,?,'Other',?,?,0,?,?,?,1)`, newId('grc'), input.listId, householdId, row.name, row.quantity || null, row.unit || null, profileId, now, now);
        added++;
      }
    }
    const result = { added, merged };
    run(`INSERT INTO ingredient_transfers (id, household_id, profile_id, request_key, payload_hash, source, result, created_at)
      VALUES (?,?,?,?,?,?,?,?)`, newId('itr'), householdId, profileId, input.requestKey, hash, JSON.stringify({ ...input.source, recipeRestricted: !!preview.recipe }), JSON.stringify(result), nowIso());
    return result;
  });
}

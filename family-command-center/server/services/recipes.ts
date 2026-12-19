import { all, get, run, tx } from '../db.js';
import { canonicalRecipeCategory } from '../../shared/recipes.js';
import { newId } from '../lib/ids.js';
import { nowIso } from '../lib/time.js';
import { ApiError } from '../lib/http.js';
import {
  DEFAULT_RECIPE_CATEGORIES, MISC_CATEGORY, isDefaultRecipeCategory, normalizeRecipeCategory, sortRecipeCategories,
} from '../../shared/recipes.js';
import type { Recipe, RecipeCollection, RecipeDraft, RecipeSummary } from '../../shared/recipes.js';

interface RecipeRow {
  id: string;
  household_id: string;
  title: string;
  description: string;
  ingredients: string;
  instructions: string;
  servings: string;
  prep_minutes: number | null;
  cook_minutes: number | null;
  category: string;
  dietary_labels: string;
  source_url: string;
  source_attribution: string;
  photo: string | null;
  notes: string;
  favorite: number;
  created_by: string;
  created_at: string;
  updated_at: string;
  version: number;
}

function toRecipe(row: RecipeRow): Recipe {
  return {
    id: row.id, title: row.title, description: row.description,
    ingredients: JSON.parse(row.ingredients), instructions: JSON.parse(row.instructions),
    servings: row.servings, prepMinutes: row.prep_minutes, cookMinutes: row.cook_minutes,
    category: row.category, dietaryLabels: JSON.parse(row.dietary_labels),
    sourceUrl: row.source_url, sourceAttribution: row.source_attribution,
    photo: row.photo, notes: row.notes, favorite: row.favorite === 1,
    createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at, version: row.version,
  };
}

/** Starter names, names the household added, and names already in use. */
export function listRecipeCategories(householdId: string): string[] {
  const custom = all<{ name: string }>(
    'SELECT name FROM recipe_categories WHERE household_id = ?', householdId,
  ).map((row) => row.name);
  const used = all<{ category: string }>(
    "SELECT DISTINCT category FROM recipes WHERE household_id = ? AND category != ''", householdId,
  ).map((row) => row.category);
  return sortRecipeCategories([...DEFAULT_RECIPE_CATEGORIES, ...custom, ...used]);
}

/** Add a category to the household list. A known name is returned unchanged. */
export function createRecipeCategory(householdId: string, profileId: string, value: string): {
  category: string; created: boolean; categories: string[];
} {
  const category = normalizeRecipeCategory(value);
  const starter = DEFAULT_RECIPE_CATEGORIES.find((name) => name.toLowerCase() === category.toLowerCase());
  const existing = starter ?? get<{ name: string }>(
    'SELECT name FROM recipe_categories WHERE household_id = ? AND name = ?', householdId, category,
  )?.name ?? null;
  if (!existing) {
    run('INSERT INTO recipe_categories (household_id, name, created_by, created_at) VALUES (?, ?, ?, ?)',
      householdId, category, profileId, nowIso());
  }
  return { category: existing ?? category, created: !existing, categories: listRecipeCategories(householdId) };
}

/** Remove a household category; its recipes move to the Miscellaneous shelf. */
export function deleteRecipeCategory(householdId: string, value: string): {
  category: string; movedRecipes: number; categories: string[];
} {
  const category = normalizeRecipeCategory(value);
  if (isDefaultRecipeCategory(category)) {
    throw ApiError.badRequest('Starter recipe categories cannot be deleted.');
  }
  return tx(() => {
    const custom = get<{ name: string }>(
      'SELECT name FROM recipe_categories WHERE household_id = ? AND name = ? COLLATE NOCASE', householdId, category,
    );
    const name = custom?.name ?? category;
    const movedRecipes = get<{ count: number }>(
      'SELECT COUNT(*) AS count FROM recipes WHERE household_id = ? AND category = ? COLLATE NOCASE', householdId, name,
    )!.count;
    if (movedRecipes > 0) {
      run(
        'UPDATE recipes SET category = ?, updated_at = ?, version = version + 1 WHERE household_id = ? AND category = ? COLLATE NOCASE',
        MISC_CATEGORY, nowIso(), householdId, name,
      );
    }
    run('DELETE FROM recipe_categories WHERE household_id = ? AND name = ? COLLATE NOCASE', householdId, name);
    return { category: name, movedRecipes, categories: listRecipeCategories(householdId) };
  });
}

export function getRecipe(householdId: string, id: string): Recipe {
  const row = get<RecipeRow>('SELECT * FROM recipes WHERE household_id = ? AND id = ?', householdId, id);
  if (!row) throw ApiError.notFound('That recipe is no longer in the Cookbook.');
  return toRecipe(row);
}

const SUMMARY_COLUMNS = `id, title, description, category, dietary_labels AS dietaryLabels,
  prep_minutes AS prepMinutes, cook_minutes AS cookMinutes, servings, source_url AS sourceUrl,
  favorite, photo IS NOT NULL AS hasPhoto, version`;

function summaries(sql: string, params: unknown[]): RecipeSummary[] {
  return all<Omit<RecipeSummary, 'favorite' | 'hasPhoto' | 'dietaryLabels'> & {
    favorite: number; hasPhoto: number; dietaryLabels: string;
  }>(sql, ...params).map((row) => ({
    ...row, favorite: row.favorite === 1, hasPhoto: row.hasPhoto === 1,
    dietaryLabels: JSON.parse(row.dietaryLabels),
  }));
}

export interface RecipeFilters {
  q?: string;
  favorite?: boolean;
  category?: string;
  maxMinutes?: number;
  sort?: 'recent' | 'title';
  offset: number;
  limit: number;
}

export function listRecipes(householdId: string, filters: RecipeFilters): RecipeCollection {
  const conditions = ['household_id = ?'];
  const params: unknown[] = [householdId];
  if (filters.q) {
    conditions.push("(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR ingredients LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\')");
    const query = '%' + filters.q.replace(/[\\%_]/g, '\\$&') + '%';
    params.push(query, query, query, query);
  }
  if (filters.favorite) conditions.push('favorite = 1');
  if (filters.category) { conditions.push('category = ?'); params.push(filters.category); }
  if (filters.maxMinutes !== undefined) {
    conditions.push('prep_minutes IS NOT NULL AND cook_minutes IS NOT NULL AND prep_minutes + cook_minutes <= ?');
    params.push(filters.maxMinutes);
  }
  const where = conditions.join(' AND ');
  const total = get<{ count: number }>(`SELECT COUNT(*) AS count FROM recipes WHERE ${where}`, ...params)!.count;
  const order = filters.sort === 'title' ? 'title COLLATE NOCASE, id' : 'created_at DESC, id';
  const recipes = summaries(`SELECT ${SUMMARY_COLUMNS} FROM recipes WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`,
    [...params, filters.limit, filters.offset]);
  return { recipes, total, categories: listRecipeCategories(householdId) };
}

export function recipeDuplicates(householdId: string, draft: Pick<RecipeDraft, 'title' | 'sourceUrl'>, exclude = ''): RecipeSummary[] {
  return summaries(`SELECT ${SUMMARY_COLUMNS} FROM recipes WHERE household_id = ? AND id != ?
    AND (LOWER(title) = LOWER(?) OR (? != '' AND source_url = ?)) ORDER BY created_at DESC LIMIT 8`,
  [householdId, exclude, draft.title, draft.sourceUrl, draft.sourceUrl]);
}

export function saveRecipe(householdId: string, profileId: string, draft: RecipeDraft,
  options: { id?: string; version?: number; allowDuplicate?: boolean } = {}): Recipe {
  return tx(() => {
    if (options.id) {
      const current = getRecipe(householdId, options.id);
      if (current.version !== options.version) throw ApiError.conflict('This recipe changed on another device. Reload it before editing.', current);
    }
    const duplicates = recipeDuplicates(householdId, draft, options.id);
    if (duplicates.length && !options.allowDuplicate) {
      throw new ApiError(409, 'recipe_duplicate', 'A recipe with this title or source is already saved.', { details: { duplicates } });
    }
    const id = options.id ?? newId('rcp');
    const now = nowIso();
    // A recipe without a category joins Miscellaneous. A name another cookbook
    // uses for a starter category ("Desserts", "Sides") joins that shelf, so the
    // Cookbook and a synced phone never split the same group in two. A new name
    // the family typed or imported is added to the household list, so it stays
    // selectable.
    const category = canonicalRecipeCategory(draft.category, listRecipeCategories(householdId));
    const values = [
      draft.title, draft.description, JSON.stringify(draft.ingredients), JSON.stringify(draft.instructions),
      draft.servings, draft.prepMinutes, draft.cookMinutes, category, JSON.stringify(draft.dietaryLabels),
      draft.sourceUrl, draft.sourceAttribution, draft.photo, draft.notes, draft.favorite ? 1 : 0,
    ];
    if (options.id) {
      run(`UPDATE recipes SET title = ?, description = ?, ingredients = ?, instructions = ?, servings = ?,
        prep_minutes = ?, cook_minutes = ?, category = ?, dietary_labels = ?, source_url = ?,
        source_attribution = ?, photo = ?, notes = ?, favorite = ?, updated_at = ?, version = version + 1
        WHERE household_id = ? AND id = ?`, ...values, now, householdId, id);
    } else {
      run(`INSERT INTO recipes (title, description, ingredients, instructions, servings, prep_minutes, cook_minutes,
        category, dietary_labels, source_url, source_attribution, photo, notes, favorite, updated_at,
        id, household_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...values, now, id, householdId, profileId, now);
    }
    if (!isDefaultRecipeCategory(category)) {
      run('INSERT OR IGNORE INTO recipe_categories (household_id, name, created_by, created_at) VALUES (?, ?, ?, ?)',
        householdId, category, profileId, now);
    }
    return getRecipe(householdId, id);
  });
}

export function favoriteRecipe(householdId: string, id: string, favorite: boolean, version: number): Recipe {
  return tx(() => {
    const recipe = getRecipe(householdId, id);
    if (recipe.version !== version) throw ApiError.conflict('This recipe changed. Reload it before saving.', recipe);
    run('UPDATE recipes SET favorite = ?, updated_at = ?, version = version + 1 WHERE household_id = ? AND id = ?',
      favorite ? 1 : 0, nowIso(), householdId, id);
    return getRecipe(householdId, id);
  });
}

export function deleteRecipe(householdId: string, id: string, version: number): void {
  tx(() => {
    const recipe = getRecipe(householdId, id);
    if (recipe.version !== version) throw ApiError.conflict('This recipe changed. Reload it before deleting.', recipe);
    run('DELETE FROM recipes WHERE household_id = ? AND id = ?', householdId, id);
  });
}

import { all, get, run, tx } from '../db.js';
import { nowIso,localDate,addDays } from '../lib/time.js';
import { getRecipe, listRecipeCategories, saveRecipe } from './recipes.js';
import { canonicalRecipeCategory } from '../../shared/recipes.js';
import type { Recipe, RecipeDraft, RecipeIngredient } from '../../shared/recipes.js';
import { ApiError } from '../lib/http.js';

/**
 * Recipe sync for a paired Reelcipe phone.
 *
 * Every recipe on the phone keeps its own id, and `recipe_links` remembers which
 * household recipe it became. That is what makes a repeat push an update rather
 * than a second copy, and what lets an edit on either side be noticed:
 * `synced_household_version` is the version the phone last saw, so a household
 * edit and a phone edit at the same time becomes a conflict instead of a
 * silent overwrite.
 *
 * A deletion never breaks a planned meal. If a meal uses the recipe it stays in
 * the household and the link is closed; otherwise it is removed. Either way the
 * tombstone stops the next sync from bringing it back.
 */

export interface SyncPushItem {
  externalId: string;
  /** Phone clock, milliseconds. Only the phone's own ordering is compared. */
  updatedAt: number;
  deletedAt?: number | null;
  /** The cook chose "keep my copy" after a conflict. */
  force?: boolean;
  /** Set when this phone copy came from a household recipe it has not linked yet. */
  adoptRecipeId?: string;
  /** The household version the phone last saw for that recipe. */
  knownVersion?: number;
  draft?: RecipeDraft;
}

export type SyncStatus =
  | 'created' | 'updated' | 'adopted' | 'unchanged' | 'stale' | 'conflict' | 'deleted' | 'kept' | 'removed';

export interface SyncPushResult {
  externalId: string;
  status: SyncStatus;
  recipeId: string | null;
  version: number | null;
  message: string;
}

interface RecipeLinkRow {
  link_id: string;
  external_id: string;
  recipe_id: string | null;
  external_updated_at: number;
  synced_household_version: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

function linkOf(linkId: string, externalId: string): RecipeLinkRow | undefined {
  return get<RecipeLinkRow>(
    'SELECT * FROM recipe_links WHERE link_id = ? AND external_id = ?', linkId, externalId,
  );
}

function rememberLink(linkId: string, externalId: string, recipeId: string | null,
  externalUpdatedAt: number, householdVersion: number): void {
  const now = nowIso();
  run(
    `INSERT INTO recipe_links (link_id, external_id, recipe_id, external_updated_at, synced_household_version, deleted_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?, ?)
     ON CONFLICT(link_id, external_id) DO UPDATE SET
       recipe_id = excluded.recipe_id,
       external_updated_at = excluded.external_updated_at,
       synced_household_version = excluded.synced_household_version,
       deleted_at = NULL,
       updated_at = excluded.updated_at`,
    linkId, externalId, recipeId, externalUpdatedAt, householdVersion, now, now,
  );
}

/** A recipe the household already has for the same page or the same dish, from the old file importer. */
function adoptable(householdId: string, draft: RecipeDraft): Recipe | null {
  const row = get<{ id: string }>(
    `SELECT id FROM recipes WHERE household_id = ?
       AND LOWER(title) = LOWER(?)
     ORDER BY updated_at DESC LIMIT 1`,
    householdId, draft.title,
  );
  return row ? getRecipe(householdId, row.id) : null;
}

function sameDraft(a: RecipeDraft, b: RecipeDraft): boolean {
  return a.title === b.title
    && a.ingredients.length === b.ingredients.length
    && a.ingredients.every((item, index) => item.name === b.ingredients[index]?.name
      && item.quantity === b.ingredients[index]?.quantity && item.unit === b.ingredients[index]?.unit)
    && a.instructions.length === b.instructions.length
    && a.instructions.every((step, index) => step === b.instructions[index])
    && a.servings === b.servings
    && a.notes === b.notes
    && a.sourceUrl === b.sourceUrl
    && a.description === b.description && a.prepMinutes === b.prepMinutes
    && a.cookMinutes === b.cookMinutes && a.category === b.category
    && JSON.stringify(a.dietaryLabels) === JSON.stringify(b.dietaryLabels)
    && a.sourceAttribution === b.sourceAttribution && a.photo === b.photo
    && a.favorite === b.favorite;
}

function upsert(householdId: string, profileId: string, linkId: string, item: SyncPushItem): SyncPushResult {
  const existing = linkOf(linkId, item.externalId);
  const draft = item.draft;
  if (!draft) throw new Error('A recipe change arrived without its recipe.');

  if (existing?.deleted_at) {
    if(item.force){const saved=saveRecipe(householdId,profileId,draft,{allowDuplicate:true});rememberLink(linkId,item.externalId,saved.id,item.updatedAt,saved.version);return {externalId:item.externalId,status:'created',recipeId:saved.id,version:saved.version,message:'Restored your chosen recipe as a new household copy.'};}
    return {
      externalId: item.externalId, status: 'removed', recipeId: null, version: null,
      message: 'This recipe was removed in Family Command Center, so it was not restored.',
    };
  }

  if (!existing) {
    // The household may already have this recipe from a backup file. Link to it
    // instead of adding a second copy of the same page or dish.
    const adoptId = item.adoptRecipeId && get<{ id: string }>(
      'SELECT id FROM recipes WHERE household_id = ? AND id = ?', householdId, item.adoptRecipeId,
    ) ? item.adoptRecipeId : null;
    const match = adoptId ? getRecipe(householdId, adoptId) : adoptable(householdId, draft);

    if (match) {
      if (!item.force && (item.knownVersion != null ? match.version !== item.knownVersion : !sameDraft(draft,match))) {
        return {
          externalId: item.externalId, status: 'conflict', recipeId: match.id, version: match.version,
          message: 'This recipe also changed in Family Command Center. Choose whose copy to keep.',
        };
      }
      if (sameDraft(draft, match)) {
        rememberLink(linkId, item.externalId, match.id, item.updatedAt, match.version);
        return {
          externalId: item.externalId, status: 'adopted', recipeId: match.id, version: match.version,
          message: 'Linked to the recipe the household already had.',
        };
      }
      const updated = saveRecipe(householdId, profileId, draft, {
        id: match.id, version: match.version, allowDuplicate: true,
      });
      rememberLink(linkId, item.externalId, updated.id, item.updatedAt, updated.version);
      return {
        externalId: item.externalId, status: 'updated', recipeId: updated.id, version: updated.version,
        message: 'Linked to the recipe the household already had and applied this edit.',
      };
    }

    const created = saveRecipe(householdId, profileId, draft, { allowDuplicate: true });
    rememberLink(linkId, item.externalId, created.id, item.updatedAt, created.version);
    return {
      externalId: item.externalId, status: 'created', recipeId: created.id, version: created.version,
      message: 'Added to the household Cookbook.',
    };
  }

  if (!existing.recipe_id) {
    if(item.force){const saved=saveRecipe(householdId,profileId,draft,{allowDuplicate:true});rememberLink(linkId,item.externalId,saved.id,item.updatedAt,saved.version);return {externalId:item.externalId,status:'created',recipeId:saved.id,version:saved.version,message:'Restored your chosen recipe as a new household copy.'};}
    return {
      externalId: item.externalId, status: 'removed', recipeId: null, version: null,
      message: 'This recipe is no longer in the household Cookbook, so it was not restored.',
    };
  }

  let current: Recipe;
  try {
    current = getRecipe(householdId, existing.recipe_id);
  } catch {
    return {
      externalId: item.externalId, status: 'removed', recipeId: null, version: null,
      message: 'This recipe is no longer in the household Cookbook, so it was not restored.',
    };
  }

  if (item.updatedAt < existing.external_updated_at) {
    return {
      externalId: item.externalId, status: 'stale', recipeId: current.id, version: current.version,
      message: 'A newer copy from this phone was already applied.',
    };
  }

  if (item.updatedAt === existing.external_updated_at && !item.force) {
    if (current.version !== existing.synced_household_version) {
      return {
        externalId: item.externalId, status: 'conflict', recipeId: current.id, version: current.version,
        message: 'This recipe changed in Family Command Center. Pull to see the latest copy.',
      };
    }
    return {
      externalId: item.externalId, status: 'unchanged', recipeId: current.id, version: current.version,
      message: 'Already up to date.',
    };
  }

  // Both sides changed since they last agreed: never overwrite without a decision.
  if (current.version !== (item.knownVersion ?? existing.synced_household_version) && !item.force) {
    return {
      externalId: item.externalId, status: 'conflict', recipeId: current.id, version: current.version,
      message: 'This recipe also changed in Family Command Center. Choose whose copy to keep.',
    };
  }

  const saved = saveRecipe(householdId, profileId, draft, {
    id: current.id, version: current.version, allowDuplicate: true,
  });
  rememberLink(linkId, item.externalId, saved.id, item.updatedAt, saved.version);
  return {
    externalId: item.externalId, status: 'updated', recipeId: saved.id, version: saved.version,
    message: 'Updated in the household Cookbook.',
  };
}

function remove(householdId: string, linkId: string, item: SyncPushItem): SyncPushResult {
  let existing = linkOf(linkId, item.externalId);
  if (!existing && item.adoptRecipeId) {
    const target=get<{version:number}>('SELECT version FROM recipes WHERE household_id=? AND id=?',householdId,item.adoptRecipeId);
    if(target){rememberLink(linkId,item.externalId,item.adoptRecipeId,0,item.knownVersion??0);existing=linkOf(linkId,item.externalId);}
  }
  const updatedAt = item.deletedAt ?? item.updatedAt;
  const now = nowIso();
  const closeLink = (kept=false) => run(
    `UPDATE recipe_links SET recipe_id = ?, deleted_at = ?, external_updated_at = ?, synced_household_version = 0, updated_at = ?
      WHERE link_id = ? AND external_id = ?`,
    kept?existing?.recipe_id??null:null,now, updatedAt, now, linkId, item.externalId,
  );

  if (existing?.deleted_at) {
    return {
      externalId: item.externalId, status: 'deleted', recipeId: null, version: null,
      message: 'Already removed.',
    };
  }
  if (existing && updatedAt < existing.external_updated_at) {
    return {
      externalId: item.externalId, status: 'stale', recipeId: existing.recipe_id, version: null,
      message: 'A newer change from this phone was already applied.',
    };
  }
  if (!existing) {
    run(
      `INSERT INTO recipe_links (link_id, external_id, recipe_id, external_updated_at, synced_household_version, deleted_at, created_at, updated_at)
       VALUES (?, ?, NULL, ?, 0, ?, ?, ?)`,
      linkId, item.externalId, updatedAt, now, now, now,
    );
    return {
      externalId: item.externalId, status: 'deleted', recipeId: null, version: null,
      message: 'Removed. It was never in the household Cookbook.',
    };
  }
  if (existing.recipe_id) {
    const current=get<{version:number}>('SELECT version FROM recipes WHERE household_id=? AND id=?',householdId,existing.recipe_id);
    if(current&&!item.force&&current.version!==(item.knownVersion??existing.synced_household_version))return {
      externalId:item.externalId,status:'conflict',recipeId:existing.recipe_id,version:current.version,
      message:'This recipe changed in Family Command Center before the deletion. Choose whose copy to keep.',
    };
    // A planned meal keeps its copy: deleting it here would leave the plan pointing at nothing.
    const planned = get<{ id: string }>(
      'SELECT id FROM meal_entries WHERE recipe_id = ? LIMIT 1', existing.recipe_id,
    );
    if (planned) {
      closeLink(true);
      return {
        externalId: item.externalId, status: 'kept', recipeId: null, version: null,
        message: 'Kept in Family Command Center because a planned meal uses it. It is no longer synced.',
      };
    }
    run('DELETE FROM recipes WHERE household_id = ? AND id = ?', householdId, existing.recipe_id);
  }
  closeLink();
  return {
    externalId: item.externalId, status: 'deleted', recipeId: null, version: null,
    message: 'Removed from the household Cookbook.',
  };
}

export function pushRecipes(
  householdId: string, profileId: string, linkId: string, items: SyncPushItem[],
): { results: SyncPushResult[]; changed: boolean } {
  return tx(() => {
    const results: SyncPushResult[] = [];
    let changed = false;
    // The phone's category is read with the household's own list, so "Desserts"
    // from the phone and "Dessert" in FCC are one group, not two. This happens
    // before the comparison, so a repeat sync is still recognised as unchanged.
    const categories = listRecipeCategories(householdId);
    for (const item of items) {
      const incoming = item.draft
        ? { ...item, draft: { ...item.draft, category: canonicalRecipeCategory(item.draft.category, categories) } }
        : item;
      const result = item.deletedAt ? remove(householdId, linkId, incoming) : upsert(householdId, profileId, linkId, incoming);
      if (result.status === 'created' || result.status === 'updated' || result.status === 'deleted') changed = true;
      results.push(result);
    }
    return { results, changed };
  });
}

export interface PullRecipe {
  externalId: string | null;
  recipeId: string;
  version: number;
  updatedAt: string;
  hasPhoto: boolean;
  draft: Omit<RecipeDraft, 'photo'>;
}

export interface PullMeal {
  id: string;
  date: string;
  mealType: string;
  title: string;
  notes: string | null;
  servings: number | null;
  baseServings: number | null;
  version: number;
  recipeId: string | null;
  recipeExternalId: string | null;
}

export interface PullResult {
  serverTime: string;
  cursor: string;
  recipes: PullRecipe[];
  meals: PullMeal[];
  deleted:{externalId:string;recipeId:string|null}[];
  hasMore:boolean;
}

const PAGE = 500;

/**
 * Everything the phone should now show. `known` is the phone reporting the
 * versions it has taken, which is what lets the next edit from either side be
 * recognised as a change rather than a conflict.
 */
export function pullChanges(
  householdId: string, linkId: string, since: string | null,
  known: Record<string, number>, timezone: string, knownRecipes:Record<string,string> = {},
): PullResult {
  const serverTime = nowIso();
  let afterTime=since??'0000',afterId='';
  if(since?.startsWith('v1:')){
    try{
      const parsed=JSON.parse(Buffer.from(since.slice(3),'base64url').toString('utf8')) as unknown;
      if(!Array.isArray(parsed)||parsed.length!==2||typeof parsed[0]!=='string'||Number.isNaN(Date.parse(parsed[0]))||typeof parsed[1]!=='string')throw new Error();
      [afterTime,afterId]=parsed;
    }catch{throw ApiError.badRequest('Invalid sync cursor.');}
  }else if(since&&Number.isNaN(Date.parse(since)))throw ApiError.badRequest('Invalid sync cursor.');
  for (const [externalId, version] of Object.entries(known)) {
    if (!Number.isInteger(version) || version <= 0) continue;
    const recipeId=knownRecipes[externalId];
    if(recipeId&&!linkOf(linkId,externalId)&&get('SELECT id FROM recipes WHERE household_id=? AND id=? AND version=?',householdId,recipeId,version))rememberLink(linkId,externalId,recipeId,0,version);
    run(
      `UPDATE recipe_links SET synced_household_version = ?
        WHERE link_id = ? AND external_id = ? AND deleted_at IS NULL
          AND recipe_id IN (SELECT id FROM recipes WHERE version = ?)`,
      version, linkId, externalId, version,
    );
  }

  const rows = all<{
    id: string; external_id: string | null; title: string; description: string; ingredients: string;
    instructions: string; servings: string; prep_minutes: number | null; cook_minutes: number | null;
    category: string; dietary_labels: string; source_url: string; source_attribution: string;
    notes: string; favorite: number; updated_at: string; version: number; has_photo: number;
  }>(
    `SELECT r.id, rl.external_id, r.title, r.description, r.ingredients, r.instructions, r.servings,
            r.prep_minutes, r.cook_minutes, r.category, r.dietary_labels, r.source_url, r.source_attribution,
            r.notes, r.favorite, r.updated_at, r.version, r.photo IS NOT NULL AS has_photo
       FROM recipes r
       LEFT JOIN recipe_links rl ON rl.recipe_id = r.id AND rl.link_id = ? AND rl.deleted_at IS NULL
      WHERE r.household_id = ? AND (r.updated_at > ? OR (r.updated_at = ? AND r.id > ?))
        AND NOT EXISTS (SELECT 1 FROM recipe_links closed WHERE closed.link_id=? AND closed.recipe_id=r.id AND closed.deleted_at IS NOT NULL)
      ORDER BY r.updated_at ASC, r.id ASC
      LIMIT ${PAGE+1}`,
    linkId, householdId, afterTime,afterTime,afterId,linkId,
  );
  const hasMore=rows.length>PAGE;if(hasMore)rows.pop();
  const deleted=all<{external_id:string;recipe_id:string|null}>(
    'SELECT external_id,recipe_id FROM recipe_links WHERE link_id=? AND (recipe_id IS NULL OR deleted_at IS NOT NULL)',linkId,
  ).map(row=>({externalId:row.external_id,recipeId:row.recipe_id}));
  for(const [externalId,recipeId] of Object.entries(knownRecipes)){
    if(!deleted.some(item=>item.externalId===externalId)&&!get('SELECT id FROM recipes WHERE household_id=? AND id=?',householdId,recipeId))deleted.push({externalId,recipeId});
  }

  const recipes: PullRecipe[] = rows.map((row) => ({
    externalId: row.external_id,
    recipeId: row.id,
    version: row.version,
    updatedAt: row.updated_at,
    hasPhoto: row.has_photo === 1,
    draft: {
      title: row.title,
      description: row.description,
      ingredients: JSON.parse(row.ingredients) as RecipeIngredient[],
      instructions: JSON.parse(row.instructions) as string[],
      servings: row.servings,
      prepMinutes: row.prep_minutes,
      cookMinutes: row.cook_minutes,
      category: row.category,
      dietaryLabels: JSON.parse(row.dietary_labels) as string[],
      sourceUrl: row.source_url,
      sourceAttribution: row.source_attribution,
      notes: row.notes,
      favorite: row.favorite === 1,
    },
  }));

  // Two weeks back and three months ahead is the window a household plans in.
  const today = localDate(new Date(),timezone);
  const from = addDays(today,-14),to=addDays(today,90);
  const meals = all<{
    id: string; date: string; meal_type: string; title: string; notes: string | null;
    servings: number | null; base_servings: number | null; version: number;
    recipe_id: string | null; external_id: string | null;
  }>(
    `SELECT e.id, e.date, e.meal_type, e.title, e.notes, e.servings, e.base_servings, e.version,
            e.recipe_id, rl.external_id
       FROM meal_entries e
       JOIN meal_plans p ON p.id = e.plan_id AND p.household_id = ?
       LEFT JOIN recipe_links rl ON rl.recipe_id = e.recipe_id AND rl.link_id = ? AND rl.deleted_at IS NULL
      WHERE e.date >= ? AND e.date <= ?
      ORDER BY e.date ASC, e.meal_type ASC`,
    householdId, linkId, from, to,
  ).map((row) => ({
    id: row.id,
    date: row.date,
    mealType: row.meal_type,
    title: row.title,
    notes: row.notes,
    servings: row.servings,
    baseServings: row.base_servings,
    version: row.version,
    recipeId: row.recipe_id,
    recipeExternalId: row.external_id,
  }));

  // With a full page the phone comes back for the rest; otherwise it is caught up to now.
  const last=rows[rows.length-1];
  const cursor = hasMore&&last ? 'v1:'+Buffer.from(JSON.stringify([last.updated_at,last.id])).toString('base64url') : serverTime;
  return { serverTime, cursor, recipes, meals,deleted,hasMore };
}

export function recipePhoto(householdId: string, recipeId: string): { contentType: string; bytes: Buffer } {
  const recipe = getRecipe(householdId, recipeId);
  if (!recipe.photo) throw Object.assign(new Error('This recipe has no photo.'), { statusCode: 404 });
  const [header, image] = recipe.photo.split(',');
  return { contentType: header.slice(5).split(';')[0] ?? 'image/jpeg', bytes: Buffer.from(image ?? '', 'base64') };
}

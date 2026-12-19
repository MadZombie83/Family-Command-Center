import { readReelcipe } from '../services/reelcipe.js';
import { tx } from '../db.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireAuth, requirePermission } from '../auth/guards.js';
import type { PermissionKey } from '../../shared/types.js';
import { ApiError } from '../lib/http.js';
import { publicRecipeUrl } from '../lib/public-fetch.js';
import { importRecipePage, importRecipePhoto, validRecipePhoto } from '../services/recipe-import.js';
import { createRecipeCategory, deleteRecipe, deleteRecipeCategory, favoriteRecipe, getRecipe, listRecipeCategories, listRecipes, recipeDuplicates, saveRecipe } from '../services/recipes.js';
import { MAX_RECIPE_CATEGORY_LENGTH } from '../../shared/recipes.js';
import { commit } from '../http/helpers.js';
import { noteAttempt } from '../lib/rate-limit.js';

const sourceUrl = z.string().trim().max(2000).transform((value) => value ? publicRecipeUrl(value).href : '');
export const recipeSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(3000).default(''),
  ingredients: z.array(z.object({
    name: z.string().trim().min(1).max(600),
    quantity: z.string().trim().max(60).default(''),
    unit: z.string().trim().max(40).default(''),
  })).max(200),
  instructions: z.array(z.string().trim().min(1).max(3000)).max(200),
  servings: z.string().trim().max(100).default(''),
  prepMinutes: z.number().int().min(0).max(10080).nullable().default(null),
  cookMinutes: z.number().int().min(0).max(10080).nullable().default(null),
  category: z.string().trim().max(80).default(''),
  dietaryLabels: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
  sourceUrl: sourceUrl.default(''),
  sourceAttribution: z.string().trim().max(300).default(''),
  photo: z.string().max(720000).refine(validRecipePhoto, 'Use a PNG, JPEG or WebP photo up to 512 KB.').nullable().default(null),
  notes: z.string().trim().max(10000).default(''),
  favorite: z.boolean().default(false),
  allowDuplicate: z.boolean().optional(),
});
const idSchema = z.object({ id: z.string().min(1).max(60) });
const versionSchema = z.number().int().positive();
let activeImports = 0;

function authorize(request: FastifyRequest, permission: PermissionKey = 'view_recipes') {
  const ctx = requireAuth(request);
  requirePermission(ctx, 'view_recipes');
  requirePermission(ctx, permission);
  return ctx;
}

async function withImportLimit<T>(profileId: string, action: () => Promise<T>): Promise<T> {
  // The window is stored, so a restart does not hand out a new allowance. Only
  // the count of imports running right now stays in memory, because that is
  // about work on this process, not about a number that must survive.
  if (activeImports >= 3 || !noteAttempt(`recipe-import:${profileId}`, 8, 60_000)) {
    throw ApiError.tooMany('Recipe imports are busy. Wait a minute and try again.');
  }
  activeImports += 1;
  try { return await action(); }
  finally { activeImports -= 1; }
}

export default async function recipeRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/recipes', async (request) => {
    const ctx = authorize(request);
    const filters = z.object({
      q: z.string().trim().max(120).optional(),
      favorite: z.enum(['true', 'false']).optional(),
      category: z.string().trim().max(80).optional(),
      maxMinutes: z.coerce.number().int().min(0).max(20160).optional(),
      sort: z.enum(['recent', 'title']).optional(),
      offset: z.coerce.number().int().min(0).max(1000000).default(0),
      limit: z.coerce.number().int().min(1).max(48).default(24),
    }).parse(request.query);
    return listRecipes(ctx.household.id, { ...filters, favorite: filters.favorite === 'true' });
  });

  app.get('/api/recipes/categories', async (request) => {
    const ctx = authorize(request);
    return { categories: listRecipeCategories(ctx.household.id) };
  });

  // Any profile that can edit recipes can name a new category for the family.
  app.post('/api/recipes/categories', { bodyLimit: 4096 }, async (request, reply) => {
    const ctx = authorize(request, 'edit_recipes');
    const { name } = z.object({ name: z.string().trim().min(1).max(MAX_RECIPE_CATEGORY_LENGTH) }).parse(request.body);
    const result = createRecipeCategory(ctx.household.id, ctx.profile.id, name);
    if (result.created) commit(['recipes'], ctx.profile.id);
    return reply.code(result.created ? 201 : 200).send(result);
  });

  app.delete('/api/recipes/categories', async (request) => {
    const ctx = authorize(request, 'edit_recipes');
    const { name } = z.object({ name: z.string().trim().min(1).max(MAX_RECIPE_CATEGORY_LENGTH) }).parse(request.query);
    const result = deleteRecipeCategory(ctx.household.id, name);
    commit(['recipes'], ctx.profile.id);
    return result;
  });

  app.post('/api/recipes/import', { bodyLimit: 4096 }, async (request) => {
    const ctx = authorize(request, 'import_recipes');
    requirePermission(ctx, 'edit_recipes');
    const { url } = z.object({ url: z.string().trim().min(1).max(2000) }).parse(request.body);
    const preview = await withImportLimit(ctx.profile.id, () => importRecipePage(url));
    return { ...preview, duplicates: preview.drafts.map((draft) => recipeDuplicates(ctx.household.id, draft)) };
  });

  app.post('/api/recipes/reelcipe/preview', { bodyLimit: 21 * 1024 * 1024 }, async (request) => {
    const ctx = authorize(request, 'import_recipes');
    requirePermission(ctx, 'edit_recipes');
    return withImportLimit(ctx.profile.id, async () => ({ recipes: readReelcipe(request.body).map((item) => ({
      ...item, duplicates: recipeDuplicates(ctx.household.id, item.draft),
    })) }));
  });

  app.post('/api/recipes/reelcipe', { bodyLimit: 21 * 1024 * 1024 }, async (request) => {
    const ctx = authorize(request, 'import_recipes');
    requirePermission(ctx, 'edit_recipes');
    const body = z.object({ backup: z.unknown(), selectedIds: z.array(z.string().uuid()).min(1).max(2000) }).parse(request.body);
    const selected = new Set(body.selectedIds);
    const entries = readReelcipe(body.backup);
    if ([...selected].some((id) => !entries.some((item) => item.id === id))) throw ApiError.badRequest('That recipe is not in this backup.');
    const drafts = entries.filter((item) => selected.has(item.id)).map((item) => recipeSchema.parse(item.draft));
    return withImportLimit(ctx.profile.id, async () => {
      const result = tx(() => {
        let imported = 0, skipped = 0;
        for (const draft of drafts) {
          if (recipeDuplicates(ctx.household.id, draft).length) { skipped++; continue; }
          saveRecipe(ctx.household.id, ctx.profile.id, draft); imported++;
        }
        return { imported, skipped };
      });
      if (result.imported) commit(['recipes'], ctx.profile.id);
      return result;
    });
  });

  app.post('/api/recipes/import-photo', { bodyLimit: 4096 }, async (request) => {
    const ctx = authorize(request, 'import_recipes');
    requirePermission(ctx, 'edit_recipes');
    const { url } = z.object({ url: z.string().trim().min(1).max(2000) }).parse(request.body);
    return { photo: await withImportLimit(ctx.profile.id, () => importRecipePhoto(url)) };
  });

  app.post('/api/recipes', { bodyLimit: 2 * 1024 * 1024 }, async (request, reply) => {
    const ctx = authorize(request, 'edit_recipes');
    const { allowDuplicate, ...draft } = recipeSchema.parse(request.body);
    const recipe = saveRecipe(ctx.household.id, ctx.profile.id, draft, { allowDuplicate });
    commit(['recipes'], ctx.profile.id);
    return reply.code(201).send({ recipe });
  });

  app.get('/api/recipes/:id', async (request) => {
    const ctx = authorize(request);
    const { id } = idSchema.parse(request.params);
    return { recipe: getRecipe(ctx.household.id, id) };
  });

  app.get('/api/recipes/:id/photo', async (request, reply) => {
    const ctx = authorize(request);
    const { id } = idSchema.parse(request.params);
    const recipe = getRecipe(ctx.household.id, id);
    if (!recipe.photo) throw ApiError.notFound('This recipe has no photo.');
    const [header, image] = recipe.photo.split(',');
    return reply.type(header.slice(5).split(';')[0]).send(Buffer.from(image, 'base64'));
  });

  app.put('/api/recipes/:id', { bodyLimit: 2 * 1024 * 1024 }, async (request) => {
    const ctx = authorize(request, 'edit_recipes');
    const { id } = idSchema.parse(request.params);
    const { version, allowDuplicate, ...draft } = recipeSchema.extend({ version: versionSchema }).parse(request.body);
    const recipe = saveRecipe(ctx.household.id, ctx.profile.id, draft, { id, version, allowDuplicate });
    commit(['recipes'], ctx.profile.id);
    return { recipe };
  });

  app.patch('/api/recipes/:id/favorite', async (request) => {
    const ctx = authorize(request, 'edit_recipes');
    const { id } = idSchema.parse(request.params);
    const { favorite, version } = z.object({ favorite: z.boolean(), version: versionSchema }).parse(request.body);
    const recipe = favoriteRecipe(ctx.household.id, id, favorite, version);
    commit(['recipes'], ctx.profile.id);
    return { recipe };
  });

  app.delete('/api/recipes/:id', async (request, reply) => {
    const ctx = authorize(request, 'edit_recipes');
    const { id } = idSchema.parse(request.params);
    const { version } = z.object({ version: z.coerce.number().int().positive() }).parse(request.query);
    deleteRecipe(ctx.household.id, id, version);
    commit(['recipes'], ctx.profile.id);
    return reply.code(204).send();
  });
}

import { emptyRecipe, type RecipeDraft, type RecipeImport } from '../../shared/recipes.js';
import { imageBytes, imageSignature, isImageDataUrl } from '../../shared/branding.js';
import { ApiError } from '../lib/http.js';
import { fetchPublicResource, publicRecipeUrl } from '../lib/public-fetch.js';

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined;
}

const ENTITIES: Record<string, string> = {
  amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ',
  frac12: '½', frac14: '¼', frac34: '¾', deg: '°', ndash: '–', mdash: '—',
};

export function recipeText(value: unknown): string {
  if (typeof value !== 'string') return '';
  const lower = value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  const parts: string[] = [];
  let cursor = 0;
  while (cursor < value.length) {
    const start = value.indexOf('<', cursor);
    if (start < 0) { parts.push(value.slice(cursor)); break; }
    parts.push(value.slice(cursor, start));
    const end = value.indexOf('>', start + 1);
    if (end < 0) { parts.push(value.slice(start)); break; }
    const tag = lower.slice(start + 1, end).trim();
    const name = /^([a-z]+)/.exec(tag)?.[1];
    if (name === 'script' || name === 'style') {
      const close = lower.indexOf('</' + name, end + 1);
      if (close < 0) break;
      const closeEnd = value.indexOf('>', close + name.length + 2);
      if (closeEnd < 0) break;
      cursor = closeEnd + 1;
      continue;
    }
    if (/^(?:br\s*\/?|\/(?:p|li|div|h[1-6]))$/.test(tag)) parts.push('\n');
    cursor = end + 1;
  }
  return parts.join('')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (original, entity: string) => {
      if (!entity.startsWith('#')) return ENTITIES[entity.toLowerCase()] ?? original;
      const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code) : '';
    })
    .replace(/[\t \r]+/g, ' ').replace(/\n\s*\n/g, '\n').trim();
}

function* jsonLdScripts(html: string): Generator<string> {
  const lower = html.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  let cursor = 0;
  let count = 0;
  while (cursor < html.length && count < 100) {
    const start = lower.indexOf('<script', cursor);
    if (start < 0) return;
    if (!/[\s>]/.test(lower[start + 7] ?? '')) { cursor = start + 7; continue; }
    const openEnd = html.indexOf('>', start + 7);
    if (openEnd < 0) return;
    const close = lower.indexOf('</script', openEnd + 1);
    if (close < 0) return;
    const closeEnd = html.indexOf('>', close + 8);
    if (closeEnd < 0) return;
    cursor = closeEnd + 1;
    count += 1;
    const attributes = html.slice(start + 7, openEnd);
    if (/\btype\s*=\s*(?:"application\/ld\+json(?:;[^"]*)?"|'application\/ld\+json(?:;[^']*)?'|application\/ld\+json)/i.test(attributes)) {
      yield html.slice(openEnd + 1, close);
    }
  }
}

function durationMinutes(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(value);
  if (!match || !match.slice(1).some((part) => part !== undefined)) return null;
  const minutes = Number(match[1] ?? 0) * 1440 + Number(match[2] ?? 0) * 60 +
    Number(match[3] ?? 0) + Number(match[4] ?? 0) / 60;
  return minutes <= 10080 ? Math.ceil(minutes) : null;
}

function textValues(value: unknown, depth = 0): string[] {
  if (depth > 10) return [];
  if (Array.isArray(value)) return value.flatMap((entry) => textValues(entry, depth + 1));
  const text = recipeText(value);
  return text ? [text] : [];
}

function instructions(value: unknown, depth = 0): string[] {
  if (depth > 10) return [];
  if (Array.isArray(value)) return value.flatMap((entry) => instructions(entry, depth + 1));
  const entry = object(value);
  if (!entry) return textValues(value);
  const nested = entry.itemListElement ?? entry.steps;
  if (nested) return instructions(nested, depth + 1);
  return textValues(entry.text ?? entry.name);
}

function imageUrl(value: unknown, source: string, depth = 0): string | null {
  if (depth > 10) return null;
  if (Array.isArray(value)) {
    for (const image of value) {
      const candidate = imageUrl(image, source, depth + 1);
      if (candidate) return candidate;
    }
    return null;
  }
  const candidate = object(value);
  const raw = typeof value === 'string' ? value : candidate?.url ?? candidate?.contentUrl;
  if (typeof raw !== 'string') return null;
  try { return publicRecipeUrl(new URL(raw, source).href).href; }
  catch { return null; }
}

function recipeNodes(data: unknown): JsonObject[] {
  const queue: { value: unknown; depth: number }[] = [{ value: data, depth: 0 }];
  const recipes: JsonObject[] = [];
  let visited = 0;
  while (queue.length && visited < 10000 && recipes.length < 10) {
    const { value, depth } = queue.pop()!;
    visited += 1;
    if (depth > 15) continue;
    if (Array.isArray(value)) {
      for (const entry of value) queue.push({ value: entry, depth: depth + 1 });
      continue;
    }
    const entry = object(value);
    if (!entry) continue;
    const types = Array.isArray(entry['@type']) ? entry['@type'] : [entry['@type']];
    if (types.some((type) => typeof type === 'string' && /^(?:https?:\/\/schema\.org\/)?Recipe$/i.test(type))) {
      recipes.push(entry);
      continue;
    }
    for (const child of Object.values(entry)) {
      if (child && typeof child === 'object') queue.push({ value: child, depth: depth + 1 });
    }
  }
  return recipes;
}

export function extractRecipes(html: string, sourceUrl: string): RecipeImport {
  const source = publicRecipeUrl(sourceUrl).href;
  const drafts: RecipeDraft[] = [];
  const imageUrls: (string | null)[] = [];
  const warnings = new Set<string>();
  for (const script of jsonLdScripts(html)) {
    let parsed: unknown;
    try { parsed = JSON.parse(script.trim()); }
    catch { continue; }
    for (const data of recipeNodes(parsed)) {
      if (drafts.length >= 10) {
        warnings.add('This page has many recipes. Review the first ten or import another recipe page.');
        break;
      }
      const draft = emptyRecipe();
      const bounded = (value: unknown, max: number) => {
        const text = recipeText(value);
        if (text.length > max) warnings.add('Some fields exceeded the import limits and were shortened. Review them against the source before saving.');
        return text.slice(0, max);
      };
      draft.title = bounded(data.name, 200);
      draft.description = bounded(data.description, 3000);
      const rawIngredients = textValues(data.recipeIngredient);
      if (rawIngredients.length > 200) warnings.add('Only the first 200 ingredients were imported. Review the source before saving.');
      draft.ingredients = rawIngredients.slice(0, 200).map((name) => ({
        name: bounded(name, 500), quantity: '', unit: '',
      }));
      if (!draft.ingredients.length) warnings.add('Ingredient data is missing. Complete it from the original recipe.');
      const steps = instructions(data.recipeInstructions);
      if (steps.length > 200) warnings.add('Only the first 200 instruction steps were imported. Review the source before saving.');
      draft.instructions = steps.slice(0, 200).map((step) => bounded(step, 3000));
      if (!draft.instructions.length) warnings.add('Instructions are missing. Complete them from the original recipe.');
      const yieldValue = object(data.recipeYield);
      draft.servings = bounded(Array.isArray(data.recipeYield)
        ? data.recipeYield.join(', ') : yieldValue?.value ?? data.recipeYield, 100);
      draft.prepMinutes = durationMinutes(data.prepTime);
      draft.cookMinutes = durationMinutes(data.cookTime);
      draft.category = bounded(textValues(data.recipeCategory).join(', '), 80);
      draft.dietaryLabels = textValues(data.suitableForDiet)
        .map((label) => label.replace(/^https?:\/\/schema\.org\//, '').slice(0, 40)).slice(0, 12);
      const authors = Array.isArray(data.author) ? data.author : [data.author];
      draft.sourceAttribution = bounded(authors.map((author) => recipeText(object(author)?.name ?? author)).filter(Boolean).join(', '), 300);
      draft.sourceUrl = source;
      drafts.push(draft);
      imageUrls.push(imageUrl(data.image, source));
    }
  }
  if (!drafts.length) {
    const draft = emptyRecipe();
    draft.sourceUrl = source;
    drafts.push(draft);
    imageUrls.push(null);
    warnings.add('No supported Recipe JSON-LD was found. The source address is preserved for manual entry.');
  }
  warnings.add('Review the ingredients, quantities, instructions and attribution before saving. Imported ingredient lines retain their original wording.');
  return { drafts, imageUrls, warnings: [...warnings] };
}

export async function importRecipePage(url: string): Promise<RecipeImport> {
  const page = await fetchPublicResource(url, 'page');
  return extractRecipes(page.body.toString('utf8'), page.url);
}

export function validRecipePhoto(value: string): boolean {
  return isImageDataUrl(value) && imageBytes(value) <= 512 * 1024 && imageSignature(value) !== null;
}

export async function importRecipePhoto(url: string): Promise<string> {
  const image = await fetchPublicResource(url, 'image');
  const data = `data:${image.contentType};base64,${image.body.toString('base64')}`;
  if (!validRecipePhoto(data)) throw ApiError.badRequest('The website did not return a valid PNG, JPEG or WebP photo.');
  return data;
}

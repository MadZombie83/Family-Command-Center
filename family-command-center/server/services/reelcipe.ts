import { z } from 'zod';
import { emptyRecipe, type RecipeDraft } from '../../shared/recipes.js';
import { publicRecipeUrl } from '../lib/public-fetch.js';

const text = (max: number) => z.string().trim().max(max);
const recipe = z.object({
  id: z.string().uuid(), title: text(180).min(1),
  ingredients: z.array(text(600).min(1)).min(1).max(80),
  steps: z.array(text(2500).min(1)).min(1).max(60),
  servings: text(60), time: text(80), sourceUrl: text(2000),
  platform: z.enum(['Instagram', 'TikTok', 'Facebook', 'Text']),
  creator: text(180), sourceText: text(24000),
});
const backup = z.object({ format: z.literal('reelcipe-backup'), version: z.literal(1), recipes: z.array(recipe).max(2000) })
  .refine((data) => new Set(data.recipes.map((item) => item.id)).size === data.recipes.length, 'Duplicate recipe IDs in this backup.');

/** Reads Reelcipe 0.1.11's documented-in-app backup shape without executing APK code. */
export function readReelcipe(value: unknown): { id: string; draft: RecipeDraft; warnings: string[] }[] {
  return backup.parse(value).recipes.map((item) => {
    const warnings: string[] = [];
    let sourceUrl = '';
    if (item.sourceUrl) {
      try { sourceUrl = publicRecipeUrl(item.sourceUrl).href; }
      catch { warnings.push('The original source address was not a public recipe URL and was left out.'); }
    }
    if (item.sourceText.length > 9000) warnings.push('The original capture text was shortened; ingredients and steps are kept in full.');
    return { id: item.id, warnings, draft: {
      ...emptyRecipe(), title: item.title,
      ingredients: item.ingredients.map((name) => ({ name, quantity: '', unit: '' })),
      instructions: item.steps, servings: item.servings, sourceUrl,
      sourceAttribution: [item.creator, item.platform !== 'Text' ? item.platform : '', 'Imported from Reelcipe'].filter(Boolean).join(' · '),
      notes: [item.time ? `Original cooking time: ${item.time}` : '', item.sourceText.slice(0, 9000)].filter(Boolean).join('\n\n'),
    } };
  });
}

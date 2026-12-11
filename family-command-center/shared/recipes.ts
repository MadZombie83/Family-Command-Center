export interface RecipeIngredient {
  name: string;
  quantity: string;
  unit: string;
}

export interface RecipeDraft {
  title: string;
  description: string;
  ingredients: RecipeIngredient[];
  instructions: string[];
  servings: string;
  prepMinutes: number | null;
  cookMinutes: number | null;
  category: string;
  dietaryLabels: string[];
  sourceUrl: string;
  sourceAttribution: string;
  photo: string | null;
  notes: string;
  favorite: boolean;
}

export interface Recipe extends RecipeDraft {
  id: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface RecipeSummary {
  id: string;
  title: string;
  description: string;
  category: string;
  dietaryLabels: string[];
  prepMinutes: number | null;
  cookMinutes: number | null;
  servings: string;
  sourceUrl: string;
  favorite: boolean;
  hasPhoto: boolean;
  version: number;
}

export interface RecipeCollection {
  recipes: RecipeSummary[];
  total: number;
  categories: string[];
}

/** A recipe with no category goes here, so every recipe sits in a group. */
export const MISC_CATEGORY = 'Miscellaneous';

/** Starter categories. A household can add more; these always stay on the list. */
export const DEFAULT_RECIPE_CATEGORIES: readonly string[] = [
  'Breakfast', 'Lunch', 'Dinner', 'Dessert', 'Snack', 'Side dish', 'Drink', MISC_CATEGORY,
];

export const MAX_RECIPE_CATEGORY_LENGTH = 40;

/** Trim and collapse spaces. An empty name means the miscellaneous category. */
export function normalizeRecipeCategory(value: string): string {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, MAX_RECIPE_CATEGORY_LENGTH).trim();
  return name || MISC_CATEGORY;
}

/**
 * Other cookbooks' names for a starter category.
 *
 * Dishweaver (formerly Reelcipe) and the phones that came before it do not use
 * the same words as FCC: they say "Desserts", "Sides", "Drinks" or "Misc".
 * Each of these names is the same shelf as the FCC name beside it, so a synced
 * recipe lands where the cook looks for it instead of in a second group.
 */
export const RECIPE_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  'breakfasts': 'Breakfast',
  'lunches': 'Lunch',
  'dinners': 'Dinner',
  'desserts': 'Dessert',
  'snacks': 'Snack',
  'side': 'Side dish',
  'sides': 'Side dish',
  'side dishes': 'Side dish',
  'drink': 'Drink',
  'drinks': 'Drink',
  'beverage': 'Drink',
  'beverages': 'Drink',
  'misc': MISC_CATEGORY,
  'other': MISC_CATEGORY,
  'uncategorised': MISC_CATEGORY,
  'uncategorized': MISC_CATEGORY,
};

/**
 * The one spelling this household uses for a category name.
 *
 * The household's own list wins, so a family that already has "Baking" keeps
 * it and a phone that sends "baking" joins the same shelf. A name the
 * household does not have yet is matched to its starter category through the
 * alias table (`Desserts` becomes `Dessert`). Anything else is kept as the
 * family wrote it, so a new name is never thrown away.
 */
export function canonicalRecipeCategory(
  value: string,
  available: readonly string[] = DEFAULT_RECIPE_CATEGORIES,
): string {
  const name = normalizeRecipeCategory(value);
  const key = name.toLowerCase();
  const known = available.find((option) => String(option).trim().toLowerCase() === key);
  if (known) return known;
  const alias = RECIPE_CATEGORY_ALIASES[key];
  if (!alias) return name;
  return available.find((option) => String(option).trim().toLowerCase() === alias.toLowerCase()) ?? alias;
}

/** True when the name is one of the starter categories, compared without case. */
export function isDefaultRecipeCategory(value: string): boolean {
  const key = value.trim().toLowerCase();
  return DEFAULT_RECIPE_CATEGORIES.some((name) => name.toLowerCase() === key);
}

/** One entry per name, ignoring case, with Miscellaneous kept last. */
export function sortRecipeCategories(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const name of names) {
    const clean = String(name ?? '').trim().replace(/\s+/g, ' ');
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  result.sort((left, right) => {
    const leftMisc = left.toLowerCase() === MISC_CATEGORY.toLowerCase();
    const rightMisc = right.toLowerCase() === MISC_CATEGORY.toLowerCase();
    if (leftMisc !== rightMisc) return leftMisc ? 1 : -1;
    return left.localeCompare(right, undefined, { sensitivity: 'base' });
  });
  return result;
}

export interface RecipeImport {
  drafts: RecipeDraft[];
  imageUrls: (string | null)[];
  warnings: string[];
}

export function emptyRecipe(): RecipeDraft {
  return {
    title: '', description: '', ingredients: [{ name: '', quantity: '', unit: '' }],
    instructions: [''], servings: '', prepMinutes: null, cookMinutes: null,
    category: MISC_CATEGORY, dietaryLabels: [], sourceUrl: '', sourceAttribution: '',
    photo: null, notes: '', favorite: false,
  };
}

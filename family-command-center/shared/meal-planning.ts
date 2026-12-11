import type { Recipe, RecipeIngredient } from './recipes.js';

export type MealRecipe = Pick<Recipe, 'id' | 'version' | 'title' | 'ingredients' | 'instructions' | 'servings' | 'sourceUrl' | 'sourceAttribution' | 'notes'>;
export interface MealSource {
  recipe: MealRecipe | null;
  ingredients: RecipeIngredient[];
  title: string;
  version: number;
  baseServings: number | null;
  servings: number | null;
}
export type IngredientSource = { recipeId: string; version: number } | { mealId: string; version: number };
export interface ShoppingRow extends RecipeIngredient {
  selected: boolean;
  warning: string;
  mergeId?: string;
  mergeVersion?: number;
}

/** Only plain amounts are arithmetic. Ranges, packages and prose remain for review. */
export function quantityNumber(value: string): number | null {
  const fractions: Record<string, string> = { '½': '1/2', '¼': '1/4', '¾': '3/4', '⅓': '1/3', '⅔': '2/3', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8' };
  const text = value.trim().replace(/(\d)([½¼¾⅓⅔⅛⅜⅝⅞])/g, '$1 $2').replace(/[½¼¾⅓⅔⅛⅜⅝⅞]/g, (v) => fractions[v]);
  let result: number;
  if (/^\d+(?:\.\d+)?$/.test(text)) result = Number(text);
  else {
    const match = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(text);
    if (!match || Number(match[3]) === 0) return null;
    result = Number(match[1] ?? 0) + Number(match[2]) / Number(match[3]);
  }
  return Number.isFinite(result) && result >= 0.000001 && result <= 1_000_000 ? result : null;
}

export function formatQuantity(value: number): string {
  for (const denominator of [1, 2, 3, 4, 8, 16, 32]) {
    const numerator = Math.round(value * denominator);
    if (Math.abs(numerator / denominator - value) > 1e-8) continue;
    if (denominator === 1) return String(numerator);
    const whole = Math.floor(numerator / denominator);
    return `${whole ? `${whole} ` : ''}${numerator % denominator}/${denominator}`;
  }
  return String(Number(value.toFixed(6)));
}

const unitGroups = [ ['cup', 'cups'], ['tbsp', 'tablespoon', 'tablespoons'], ['tsp', 'teaspoon', 'teaspoons'], ['g', 'gram', 'grams'], ['kg', 'kilogram', 'kilograms'], ['ml', 'milliliter', 'milliliters'], ['l', 'liter', 'liters'], ['oz', 'ounce', 'ounces'], ['lb', 'lbs', 'pound', 'pounds'] ];
export function canonicalUnit(unit: string): string {
  const text = unit.trim().toLowerCase().replace(/\.$/, '');
  return unitGroups.find((group) => group.includes(text))?.[0] ?? text;
}

export function reviewIngredients(ingredients: RecipeIngredient[], base: number | null, servings: number | null): ShoppingRow[] {
  return ingredients.map((ingredient) => {
    let { name, quantity, unit } = ingredient;
    // Imported ingredient lines may contain their amount. Keep package sizes/ranges intact.
    if (!quantity && !unit) {
      const match = /^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?[½¼¾⅓⅔⅛⅜⅝⅞]?|[½¼¾⅓⅔⅛⅜⅝⅞])\s+(.+)$/.exec(name);
      if (match && !/^(?:to\b|[-–—(\d])/.test(match[2])) {
        quantity = match[1];
        name = match[2];
        const words = /^(\S+)\s+(.+)$/.exec(name);
        if (words && unitGroups.some((group) => group.includes(words[1].toLowerCase().replace(/\.$/, '')))) {
          unit = words[1]; name = words[2];
        }
      }
    }
    const amount = quantityNumber(quantity);
    let warning = '';
    if (base !== null && servings !== null && base !== servings) {
      if (amount !== null && amount * servings / base >= 0.000001 && amount * servings / base <= 1_000_000) quantity = formatQuantity(amount * servings / base);
      else warning = 'Amount left unchanged. Check this ingredient for the planned servings.';
    }
    if (base === null || servings === null) warning = 'Serving size is unconfirmed. Check the amount.';
    if (!quantity) warning = 'No separate amount found. Check the original ingredient wording.';
    if (name.length > 120 || quantity.length > 40 || unit.length > 20) warning = 'Shorten this ingredient before adding it to groceries.';
    return { name, quantity, unit, selected: true, warning };
  });
}

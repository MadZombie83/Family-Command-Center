import { ReelcipeImporter } from '../components/ReelcipeImporter.js';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { DEFAULT_RECIPE_CATEGORIES, MISC_CATEGORY, emptyRecipe, isDefaultRecipeCategory, type Recipe, type RecipeCollection, type RecipeDraft, type RecipeImport, type RecipeSummary } from '../../../shared/recipes.js';
import { MealPlanner } from '../components/MealPlanner.js';
import { IngredientReview } from '../components/IngredientReview.js';
import '../styles/meal-planning.css';
import { Icon } from '../components/Icon.js';
import { EmptyState, Field, Modal, Page } from '../components/ui.js';
import { api, ApiError } from '../lib/api.js';
import { useApp } from '../lib/store.js';
import { isModuleAvailable } from '../../../shared/modules.js';
import { viewerModuleTarget } from '../lib/modules.js';
import '../styles/cookbook.css';

interface EditorState {
  draft: RecipeDraft;
  id?: string;
  version?: number;
  imageUrl?: string | null;
}

// Households type all sorts of things into the source URL (or import one that
// is relative), and a bad string must not take the whole recipe page down.
const sourceHost = (url: string) => {
  try { return new URL(url).hostname || url; } catch { return url; }
};

const minutesLabel = (recipe: Pick<RecipeDraft, 'prepMinutes' | 'cookMinutes'>) => {
  if (recipe.prepMinutes === null && recipe.cookMinutes === null) return 'Time not specified';
  if (recipe.prepMinutes === null || recipe.cookMinutes === null) {
    return recipe.prepMinutes !== null ? `${recipe.prepMinutes} min prep` : `${recipe.cookMinutes} min cooking`;
  }
  return `${recipe.prepMinutes + recipe.cookMinutes} min`;
};

export function CookbookPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can, readOnly, settings, bootstrap, notify } = useApp();
  const canView = can('view_recipes');
  const canEdit = can('edit_recipes') && !readOnly;
  const canImport = can('import_recipes') && canEdit;
  const showDishweaver = isModuleAvailable(settings, 'dishweaver', viewerModuleTarget(bootstrap));
  const [collection, setCollection] = useState<RecipeCollection | null>(null);
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [categories, setCategories] = useState<string[]>([...DEFAULT_RECIPE_CATEGORIES]);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [favorite, setFavorite] = useState(false);
  const [maxMinutes, setMaxMinutes] = useState('');
  const [sort, setSort] = useState('recent');
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [categoryBusy, setCategoryBusy] = useState('');
  const [categoryError, setCategoryError] = useState('');
  const [reelcipeOpen, setReelcipeOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [shoppingOpen, setShoppingOpen] = useState(false);

  useEffect(() => {
    const timeout = window.setTimeout(() => { setSearch(query); setPage(0); }, 250);
    return () => window.clearTimeout(timeout);
  }, [query]);

  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ scopes?: string[] }>).detail?.scopes?.includes('recipes')) {
        setRevision((value) => value + 1);
      }
    };
    window.addEventListener('fcc:change', changed);
    return () => window.removeEventListener('fcc:change', changed);
  }, []);

  // The category list loads on its own so the editor has it on a recipe page
  // too, where no collection is loaded.
  useEffect(() => {
    if (!canView) return;
    const controller = new AbortController();
    api.get<{ categories: string[] }>('/api/recipes/categories', { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setCategories(result.categories); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [canView, revision]);

  // Recipe content stays out of the general browser-wide offline cache.
  useEffect(() => {
    if (!canView) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setRecipe(null);
    const params = new URLSearchParams({
      q: search, category, favorite: String(favorite), sort, offset: String(page * 24), limit: '24',
    });
    if (maxMinutes) params.set('maxMinutes', maxMinutes);
    const load = async () => {
      try {
        if (id) {
          const result = await api.get<{ recipe: Recipe }>(`/api/recipes/${encodeURIComponent(id)}`, { signal: controller.signal });
          if (!controller.signal.aborted) setRecipe(result.recipe);
        } else {
          const result = await api.get<RecipeCollection>(`/api/recipes?${params}`, { signal: controller.signal });
          if (!controller.signal.aborted) setCollection(result);
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError((failure as Error).message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [canView, id, search, category, favorite, maxMinutes, sort, page, revision]);

  async function save(draft: RecipeDraft, allowDuplicate = false): Promise<void> {
    const path = editor?.id ? `/api/recipes/${editor.id}` : '/api/recipes';
    const body = { ...draft, version: editor?.version, allowDuplicate };
    try {
      const result = editor?.id
        ? await api.put<{ recipe: Recipe }>(path, body)
        : await api.post<{ recipe: Recipe }>(path, body);
      setEditor(null);
      setRevision((value) => value + 1);
      navigate(`/cookbook/${result.recipe.id}`);
    } catch (failure) {
      const error = failure as ApiError;
      if (error.code === 'recipe_duplicate' && !allowDuplicate) {
        const names = (error.details as { duplicates?: RecipeSummary[] })?.duplicates?.map((item) => item.title).join(', ');
        if (window.confirm(`Already saved: ${names ?? 'a matching recipe'}. Save this as a separate recipe?`)) {
          return save(draft, true);
        }
      }
      throw failure;
    }
  }

  async function changeRecipe(action: () => Promise<unknown>) {
    setActionBusy(true);
    setError('');
    try { await action(); setRevision((value) => value + 1); }
    catch (failure) { setError((failure as Error).message); }
    finally { setActionBusy(false); }
  }

  async function removeCategory(name: string) {
    if (!canEdit || categoryBusy) return;
    if (!window.confirm(`Delete the category “${name}”? Recipes in it move to Miscellaneous.`)) return;
    setCategoryBusy(name);
    setCategoryError('');
    try {
      const result = await api.del<{ categories: string[]; movedRecipes: number }>(
        `/api/recipes/categories?name=${encodeURIComponent(name)}`,
      );
      setCategories(result.categories);
      if (category.toLowerCase() === name.toLowerCase()) setCategory('');
      setRevision((value) => value + 1);
      notify(result.movedRecipes > 0
        ? `Category deleted. ${result.movedRecipes} recipe${result.movedRecipes === 1 ? '' : 's'} moved to Miscellaneous.`
        : 'Category deleted', 'success');
    } catch (failure) {
      setCategoryError((failure as Error).message);
    } finally {
      setCategoryBusy('');
    }
  }

  if (!canView) return <EmptyState icon="lock" title="Cookbook access is restricted" hint="Ask a household administrator for View Cookbook permission." />;

  return (
    <div className={id ? 'cookbook cookbook--detail' : 'cookbook'}>
      <Page title="Cookbook" icon="utensils" help="cookbook" actions={
        <div className="row gap-8">
          {id ? <Link className="btn btn--sm" to="/cookbook"><Icon name="arrowLeft" size={14} /> All recipes</Link> : null}
          {canImport && showDishweaver ? <button className="btn btn--sm" onClick={() => setReelcipeOpen(true)} data-focusable>
            <Icon name="download" size={14} /> Import from Dishweaver
          </button> : null}
          {canImport ? <button className="btn btn--sm" onClick={() => setImportOpen(true)} data-focusable>
            <Icon name="download" size={14} /> Import from website
          </button> : null}
          {canEdit && !id ? <button className="btn btn--sm" onClick={() => { setCategoryError(''); setCategoriesOpen(true); }} data-focusable>
            <Icon name="tag" size={14} /> Manage categories
          </button> : null}
          {canEdit ? <button className="btn btn--sm btn--primary" onClick={() => setEditor({ draft: emptyRecipe() })} data-focusable>
            <Icon name="plus" size={14} /> Add recipe
          </button> : null}
        </div>
      } />

      {!id ? <>
        <div className="cookbook__filters">
          <Field label="Search recipes">
            <input className="input" type="search" value={query} maxLength={120}
              onChange={(event) => setQuery(event.target.value)} placeholder="Title, ingredient or household note" />
          </Field>
          <Field label="Category">
            <select className="select" value={category} onChange={(event) => { setCategory(event.target.value); setPage(0); }}>
              <option value="">All categories</option>
              {categories.map((value) => <option key={value}>{value}</option>)}
            </select>
          </Field>
          <Field label="Total time">
            <select className="select" value={maxMinutes} onChange={(event) => { setMaxMinutes(event.target.value); setPage(0); }}>
              <option value="">Any time</option><option value="15">15 minutes or less</option>
              <option value="30">30 minutes or less</option><option value="60">An hour or less</option>
            </select>
          </Field>
          <Field label="Sort">
            <select className="select" value={sort} onChange={(event) => { setSort(event.target.value); setPage(0); }}>
              <option value="recent">Recently added</option><option value="title">Title</option>
            </select>
          </Field>
          <label className="cookbook__favorite-filter">
            <input type="checkbox" checked={favorite} onChange={(event) => { setFavorite(event.target.checked); setPage(0); }} />
            Family favorites
          </label>
        </div>
        {loading ? <p role="status">Loading recipes…</p> : null}
        {!loading && !error && collection?.total === 0 ? <EmptyState icon="utensils" title="No recipes found"
          hint={search || category || favorite || maxMinutes ? 'Try another search or clear a filter.' : 'Save a family recipe or import one from a website.'} /> : null}
        <div className="cookbook__grid" aria-busy={loading}>
          {collection?.recipes.map((item) => (
            <Link className="recipe-card" key={item.id} to={`/cookbook/${item.id}`} data-focusable>
              {item.hasPhoto ? <img src={`/api/recipes/${item.id}/photo?v=${item.version}`} alt="" loading="lazy" />
                : <div className="recipe-card__placeholder"><Icon name="utensils" size={32} /></div>}
              <div className="recipe-card__body">
                <div className="row gap-8">
                  <h2>{item.title}</h2>
                  {item.favorite ? <span aria-label="Family favorite"><Icon name="star" size={16} /></span> : null}
                </div>
                {item.description ? <p>{item.description}</p> : null}
                <div className="recipe-card__meta">
                  <span>{minutesLabel(item)}</span>{item.category ? <span>{item.category}</span> : null}
                </div>
              </div>
            </Link>
          ))}
        </div>
        {collection && collection.total > 24 ? <div className="cookbook__pagination">
          <button className="btn" disabled={page === 0 || loading} onClick={() => setPage(page - 1)}>Previous</button>
          <span>{page * 24 + 1}–{Math.min((page + 1) * 24, collection.total)} of {collection.total}</span>
          <button className="btn" disabled={(page + 1) * 24 >= collection.total || loading} onClick={() => setPage(page + 1)}>Next</button>
        </div> : null}
      </> : loading ? <p role="status">Loading recipe…</p> : recipe ? <article className="recipe-detail">
        <div className="recipe-detail__heading">
          <div>
            {recipe.category ? <p className="recipe-detail__category">{recipe.category}</p> : null}
            <h2>{recipe.title}</h2>
            {recipe.description ? <p className="recipe-detail__description">{recipe.description}</p> : null}
            <div className="recipe-detail__facts">
              {recipe.servings ? <span>Servings · {recipe.servings}</span> : null}
              {recipe.prepMinutes !== null ? <span>Prep · {recipe.prepMinutes} min</span> : null}
              {recipe.cookMinutes !== null ? <span>Cook · {recipe.cookMinutes} min</span> : null}
              {recipe.dietaryLabels.map((label) => <span key={label}>{label}</span>)}
            </div>
          </div>
          {recipe.photo ? <img className="recipe-detail__photo" src={recipe.photo} alt={recipe.title} /> : null}
        </div>
        <div className="recipe-detail__actions row gap-8">
          {canEdit ? <>
            <button className="btn" disabled={actionBusy} onClick={() => void changeRecipe(() =>
              api.patch(`/api/recipes/${recipe.id}/favorite`, { favorite: !recipe.favorite, version: recipe.version }))}>
              <Icon name="star" size={15} /> {recipe.favorite ? 'Remove favorite' : 'Family favorite'}
            </button>
            <button className="btn" onClick={() => setEditor({ draft: recipe, id: recipe.id, version: recipe.version })}>
              <Icon name="edit" size={15} /> Edit
            </button>
            <button className="btn btn--ghost" disabled={actionBusy} onClick={() => {
              if (!window.confirm(`Delete “${recipe.title}” from the household Cookbook?`)) return;
              void changeRecipe(async () => {
                await api.del(`/api/recipes/${recipe.id}?version=${recipe.version}`);
                navigate('/cookbook');
              });
            }}><Icon name="trash" size={15} /> Delete</button>
          </> : null}
          {can('edit_groceries') && !readOnly ? <>
            <button className="btn btn--primary" onClick={() => setPlanOpen(true)}>Plan a meal</button>
            <button className="btn" onClick={() => setShoppingOpen(true)}>
              <Icon name="cart" size={15} /> Add ingredients to shopping list
            </button>
          </> : null}
          <button className="btn btn--ghost" onClick={() => window.print()}>Print recipe</button>
          <Link className="btn btn--ghost" to="/groceries">Open meal plan & groceries</Link>
        </div>
        <div className="recipe-detail__columns">
          <section>
            <h3>Ingredients</h3>
            {recipe.ingredients.length ? <ul className="recipe-detail__ingredients">
              {recipe.ingredients.map((ingredient, index) => <li key={index}>
                {[ingredient.quantity, ingredient.unit, ingredient.name].filter(Boolean).join(' ')}
              </li>)}
            </ul> : <p className="muted">Ingredients have not been added.</p>}
          </section>
          <section>
            <h3>Instructions</h3>
            {recipe.instructions.length ? <ol className="recipe-detail__instructions">
              {recipe.instructions.map((step, index) => <li key={index}>{step}</li>)}
            </ol> : <p className="muted">Instructions have not been added.</p>}
          </section>
        </div>
        {recipe.notes ? <section className="recipe-detail__notes"><h3>Household notes</h3><p>{recipe.notes}</p></section> : null}
        {recipe.sourceAttribution || recipe.sourceUrl ? <footer className="recipe-detail__source">
          {recipe.sourceAttribution ? <p>{recipe.sourceAttribution}</p> : null}
          {recipe.sourceUrl ? <a href={recipe.sourceUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Original recipe · {sourceHost(recipe.sourceUrl)}</a> : null}
        </footer> : null}
      </article> : null}
      {error ? <div className="banner banner--warn" role="alert">{error}
        <button className="btn btn--sm" onClick={() => setRevision((value) => value + 1)}>Try again</button>
      </div> : null}
      {planOpen && recipe ? <MealPlanner recipe={recipe} onClose={() => setPlanOpen(false)} onSaved={(date) => navigate(`/groceries?week=${date}`)} /> : null}
      {shoppingOpen && recipe ? <IngredientReview source={{ recipeId: recipe.id, version: recipe.version }} onClose={() => setShoppingOpen(false)} onSaved={() => undefined} /> : null}
      {categoriesOpen && canEdit ? <Modal open title="Recipe categories" icon="utensils"
        onClose={categoryBusy ? () => undefined : () => setCategoriesOpen(false)}
        footer={<><div className="spacer" /><button className="btn" disabled={Boolean(categoryBusy)} onClick={() => setCategoriesOpen(false)}>Done</button></>}>
        <p className="field__hint" style={{ marginBottom: 12 }}>Starter categories stay on the list. Deleting a custom category moves its recipes to Miscellaneous.</p>
        {categoryError ? <p className="auth-error" role="alert">{categoryError}</p> : null}
        <div className="stack gap-8">
          {categories.map((name) => {
            const starter = isDefaultRecipeCategory(name);
            return <div className="setting-row" key={name}>
              <div className="setting-row__title">{name}</div>
              {starter ? <span className="pill pill--muted">Starter</span> : (
                <button className="btn btn--sm btn--ghost" type="button" disabled={Boolean(categoryBusy)}
                  onClick={() => void removeCategory(name)} aria-label={`Delete category ${name}`} data-focusable>
                  <Icon name="trash" size={14} /> {categoryBusy === name ? 'Deleting…' : 'Delete'}
                </button>
              )}
            </div>;
          })}
        </div>
      </Modal> : null}
      {editor && canEdit ? <RecipeEditor initial={editor} canImport={canImport} categories={categories}
        onClose={() => setEditor(null)} onSave={save} /> : null}
      {reelcipeOpen && canImport && showDishweaver ? <ReelcipeImporter onClose={() => setReelcipeOpen(false)} onSaved={() => setRevision((value) => value + 1)} /> : null}
      {importOpen && canImport ? <RecipeImporter onClose={() => setImportOpen(false)} onReview={(draft, imageUrl) => {
        setImportOpen(false); setEditor({ draft, imageUrl });
      }} /> : null}
    </div>
  );
}

function RecipeImporter({ onClose, onReview }: {
  onClose: () => void;
  onReview: (draft: RecipeDraft, imageUrl?: string | null) => void;
}) {
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<RecipeImport & { duplicates: RecipeSummary[][] } | null>(null);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function importPage() {
    setBusy(true); setError(''); setPreview(null);
    try {
      setPreview(await api.post('/api/recipes/import', { url }));
      setSelected(0);
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <Modal open title="Import from website" icon="download" onClose={busy ? () => undefined : onClose}>
    <form className="stack gap-12" onSubmit={(event) => { event.preventDefault(); void importPage(); }}>
      <Field label="Recipe website" hint="FCC contacts this public website to read recipe data. Review the source’s terms before importing.">
        <input className="input" type="url" value={url} maxLength={2000} required autoFocus placeholder="https://…"
          onChange={(event) => { setUrl(event.target.value); setPreview(null); setError(''); }} />
      </Field>
      <button className="btn btn--primary" type="submit" disabled={busy}>{busy ? 'Reading recipe…' : 'Read recipe'}</button>
      {error ? <p className="auth-error" role="alert">{error}</p> : null}
    </form>
    {preview ? <div className="stack gap-12" style={{ marginTop: 18 }}>
      {preview.drafts.length > 1 ? <Field label="Choose a recipe">
        <select className="select" value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
          {preview.drafts.map((draft, index) => <option value={index} key={index}>{draft.title || 'Untitled recipe'}</option>)}
        </select>
      </Field> : <h3>{preview.drafts[0].title || 'Complete this recipe manually'}</h3>}
      <ul className="recipe-import__warnings">{preview.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
      {preview.duplicates[selected]?.length ? <p className="banner banner--warn">
        Similar recipes already saved · {preview.duplicates[selected].map((item) => item.title).join(', ')}
      </p> : null}
      <button className="btn btn--primary" onClick={() => onReview(preview.drafts[selected], preview.imageUrls[selected])}>Review recipe</button>
    </div> : null}
    {!busy ? <button className="btn btn--ghost" style={{ marginTop: 14 }} onClick={() => onReview({ ...emptyRecipe(), sourceUrl: url.trim() })}>
      Enter recipe manually
    </button> : null}
  </Modal>;
}

const NEW_CATEGORY = '__new';

function RecipeEditor({ initial, canImport, categories, onClose, onSave }: {
  initial: EditorState; canImport: boolean; categories: string[];
  onClose: () => void; onSave: (draft: RecipeDraft) => Promise<void>;
}) {
  const [draft, setDraft] = useState<RecipeDraft>(initial.draft);
  const [steps, setSteps] = useState(initial.draft.instructions.join('\n\n'));
  const [labels, setLabels] = useState(initial.draft.dietaryLabels.join(', '));
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [newCategory, setNewCategory] = useState('');
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState('');
  const change = <K extends keyof RecipeDraft>(key: K, value: RecipeDraft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const categoryOptions = categories.includes(draft.category) || !draft.category
    ? categories : [draft.category, ...categories];

  async function submit() {
    setBusy(true); setError('');
    try {
      let category = draft.category;
      if (creatingCategory) {
        const name = newCategory.trim().replace(/\s+/g, ' ');
        if (!name) throw new Error('Type a name for the new category.');
        category = (await api.post<{ category: string }>('/api/recipes/categories', { name })).category;
      }
      await onSave({
        ...draft, category, ingredients: draft.ingredients.filter((ingredient) => ingredient.name.trim()),
        instructions: steps.split(/\n\s*\n/).map((step) => step.trim()).filter(Boolean),
        dietaryLabels: [...new Set(labels.split(',').map((label) => label.trim()).filter(Boolean))],
      });
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  async function upload(file: File | undefined) {
    if (!file) return;
    if (file.size > 512 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Use a PNG, JPEG or WebP photo up to 512 KB.'); return;
    }
    setPhotoBusy(true); setError('');
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('The photo could not be read.'));
        reader.readAsDataURL(file);
      });
      change('photo', data);
    } catch (failure) { setError((failure as Error).message); }
    finally { setPhotoBusy(false); }
  }

  return <Modal open wide title={initial.id ? 'Edit recipe' : 'Add recipe'} icon="utensils"
    onClose={busy || photoBusy ? () => undefined : onClose} footer={<>
      {error ? <span className="auth-error" role="alert">{error}</span> : null}
      <div className="spacer" />
      <button className="btn btn--ghost" disabled={busy || photoBusy} onClick={onClose}>Cancel</button>
      <button className="btn btn--primary" form="recipe-editor" type="submit" disabled={busy || photoBusy || !draft.title.trim()}>
        {busy ? 'Saving…' : 'Save recipe'}
      </button>
    </>}>
    <form id="recipe-editor" className="stack gap-16" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <Field label="Recipe title"><input className="input" autoFocus required maxLength={200} value={draft.title}
        onChange={(event) => change('title', event.target.value)} /></Field>
      <Field label="Description"><textarea className="textarea" maxLength={3000} value={draft.description}
        onChange={(event) => change('description', event.target.value)} /></Field>
      <div className="form-grid">
        <Field label="Servings or yield"><input className="input" maxLength={100} value={draft.servings} onChange={(event) => change('servings', event.target.value)} placeholder="4 servings" /></Field>
        <Field label="Category" hint="A recipe with no category goes to Miscellaneous.">
          <select className="select" value={creatingCategory ? NEW_CATEGORY : draft.category || MISC_CATEGORY}
            onChange={(event) => {
              if (event.target.value === NEW_CATEGORY) {
                setCreatingCategory(true); setNewCategory(''); return;
              }
              setCreatingCategory(false);
              change('category', event.target.value);
            }}>
            {categoryOptions.map((value) => <option key={value} value={value}>{value}</option>)}
            <option value={NEW_CATEGORY}>Create a new category…</option>
          </select>
        </Field>
        <Field label="Preparation time, minutes"><input className="input" type="number" min="0" max="10080" value={draft.prepMinutes ?? ''}
          onChange={(event) => change('prepMinutes', event.target.value === '' ? null : Number(event.target.value))} /></Field>
        <Field label="Cooking time, minutes"><input className="input" type="number" min="0" max="10080" value={draft.cookMinutes ?? ''}
          onChange={(event) => change('cookMinutes', event.target.value === '' ? null : Number(event.target.value))} /></Field>
      </div>
      {creatingCategory ? <Field label="New category name" hint="Up to 40 characters. The family can use it for other recipes.">
        <input className="input" autoFocus maxLength={40} value={newCategory} placeholder="Sunday roast"
          onChange={(event) => setNewCategory(event.target.value)} />
      </Field> : null}
      <Field label="Dietary labels" hint="Enter labels you have verified, separated by commas.">
        <input className="input" value={labels} onChange={(event) => setLabels(event.target.value)} placeholder="Vegetarian, dairy-free" />
      </Field>
      <section className="recipe-editor__ingredients">
        <h3>Ingredients</h3>
        <p className="field__hint">Imported lines keep their original wording. Separate quantity and unit when you can verify them.</p>
        {draft.ingredients.map((ingredient, index) => (
          <div className="recipe-editor__ingredient" key={index}>
            <Field label={`Quantity ${index + 1}`}><input className="input" maxLength={60} value={ingredient.quantity} placeholder="1½"
              onChange={(event) => change('ingredients', draft.ingredients.map((value, position) => position === index ? { ...value, quantity: event.target.value } : value))} /></Field>
            <Field label={`Unit ${index + 1}`}><input className="input" maxLength={40} value={ingredient.unit} placeholder="cups"
              onChange={(event) => change('ingredients', draft.ingredients.map((value, position) => position === index ? { ...value, unit: event.target.value } : value))} /></Field>
            <Field label={`Ingredient ${index + 1}`}><input className="input" maxLength={600} value={ingredient.name} placeholder="Flour"
              onChange={(event) => change('ingredients', draft.ingredients.map((value, position) => position === index ? { ...value, name: event.target.value } : value))} /></Field>
            <button className="btn btn--icon btn--ghost" type="button" aria-label={`Remove ingredient ${index + 1}`}
              onClick={() => change('ingredients', draft.ingredients.filter((_, position) => position !== index))}><Icon name="x" size={15} /></button>
          </div>
        ))}
        <button className="btn btn--sm" type="button" disabled={draft.ingredients.length >= 200}
          onClick={() => change('ingredients', [...draft.ingredients, { name: '', quantity: '', unit: '' }])}>
          <Icon name="plus" size={14} /> Add ingredient
        </button>
      </section>
      <Field label="Instructions" hint="Separate instruction steps with a blank line.">
        <textarea className="textarea recipe-editor__steps" value={steps} onChange={(event) => setSteps(event.target.value)} />
      </Field>
      <div className="form-grid">
        <Field label="Original source URL"><input className="input" type="url" maxLength={2000} value={draft.sourceUrl}
          onChange={(event) => change('sourceUrl', event.target.value)} /></Field>
        <Field label="Source attribution"><input className="input" maxLength={300} value={draft.sourceAttribution}
          onChange={(event) => change('sourceAttribution', event.target.value)} placeholder="Author, publication or family member" /></Field>
      </div>
      <Field label="Household notes"><textarea className="textarea" maxLength={10000} value={draft.notes} onChange={(event) => change('notes', event.target.value)} /></Field>
      <section className="stack gap-8">
        <h3>Recipe photo</h3>
        {draft.photo ? <img className="recipe-editor__photo" src={draft.photo} alt="Recipe preview" /> : null}
        <Field label="Upload a photo" hint="PNG, JPEG or WebP, up to 512 KB. Stored privately on your household server.">
          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => void upload(event.target.files?.[0])} />
        </Field>
        {initial.imageUrl && canImport ? <button className="btn" type="button" disabled={busy || photoBusy}
          onClick={() => {
            setPhotoBusy(true); setError('');
            void api.post<{ photo: string }>('/api/recipes/import-photo', { url: initial.imageUrl })
              .then((result) => change('photo', result.photo))
              .catch((failure: Error) => setError(failure.message))
              .finally(() => setPhotoBusy(false));
          }}>{photoBusy ? 'Reading photo…' : 'Import website photo'}</button> : null}
        {draft.photo ? <button className="btn btn--ghost" type="button" onClick={() => change('photo', null)}>Remove photo</button> : null}
      </section>
      <label className="row gap-8"><input type="checkbox" checked={draft.favorite} onChange={(event) => change('favorite', event.target.checked)} /> Family favorite</label>
    </form>
  </Modal>;
}

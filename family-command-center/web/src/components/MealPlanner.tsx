import { useEffect, useState } from 'react';
import type { MealPlanEntry } from '../../../shared/types.js';
import type { Recipe } from '../../../shared/recipes.js';
import type { MealSource } from '../../../shared/meal-planning.js';
import { reviewIngredients } from '../../../shared/meal-planning.js';
import { api } from '../lib/api.js';
import { useApp } from '../lib/store.js';
import { todayIn } from '../lib/format.js';
import { Field, Modal } from './ui.js';

export function MealPlanner({ recipe, entry, onClose, onSaved }: {
  recipe?: Recipe; entry?: MealPlanEntry; onClose: () => void; onSaved: (date: string) => void;
}) {
  const { profiles, timezone, can, readOnly, notify } = useApp();
  const editable = can('edit_groceries') && !readOnly;
  const [source, setSource] = useState<MealSource | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(!entry);
  const [form, setForm] = useState({ date: entry?.date ?? todayIn(timezone), mealType: entry?.mealType ?? 'dinner',
    title: entry?.title ?? recipe?.title ?? '', notes: entry?.notes ?? '', assignedTo: entry?.assignedTo ?? '',
    ingredients: entry?.ingredients.join('\n') ?? '', base: '', servings: '' });
  useEffect(() => {
    if (recipe) {
      const count = /^(\d+(?:\.\d+)?)(?:\s+(?:servings?|people))?$/i.exec(recipe.servings.trim())?.[1] ?? '';
      setForm((value) => ({ ...value, base: count, servings: count }));
      return;
    }
    if (!entry) return;
    let active = true;
    void api.get<MealSource>(`/api/meals/${entry.id}/details`).then((result) => {
      if (!active) return;
      if (result.version !== entry.version) throw new Error('This meal changed. Close and reopen it.');
      setSource(result);
      setForm((value) => ({ ...value, base: result.baseServings?.toString() ?? '', servings: result.servings?.toString() ?? '' }));
      setReady(true);
    }).catch((failure) => { if (active) setError((failure as Error).message); });
    return () => { active = false; };
  }, [recipe, entry]);
  const details = recipe ?? source?.recipe;
  const rows = details ? reviewIngredients(details.ingredients, Number(form.base) || null, Number(form.servings) || null) : [];
  const validServings = (!form.base && !form.servings) || (Number(form.base) > 0 && Number(form.base) <= 1000 && Number(form.servings) > 0 && Number(form.servings) <= 1000);
  async function save() {
    setBusy(true); setError('');
    try {
      await api.put('/api/meals', { id: entry?.id, version: entry?.version, date: form.date, mealType: form.mealType,
        title: form.title, notes: form.notes || null, assignedTo: form.assignedTo || null,
        ...(recipe ? { recipe: { id: recipe.id, version: recipe.version } } : {}),
        ...(details ? { baseServings: Number(form.base) || null, servings: Number(form.servings) || null } : {
          ingredients: form.ingredients.split('\n').map((value) => value.trim()).filter(Boolean),
        }),
      });
      notify('Meal saved in the weekly plan', 'success'); onSaved(form.date); onClose();
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!entry || !window.confirm(`Remove “${entry.title}” from the meal plan?`)) return;
    setBusy(true); setError('');
    try { await api.del(`/api/meals/${entry.id}?version=${entry.version}`); onSaved(form.date); onClose(); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <Modal open onClose={() => { if (!busy) onClose(); }} title={entry ? 'Planned meal' : 'Plan a meal'} icon="utensils" footer={<>
    {entry && editable ? <button className="btn btn--ghost" disabled={busy || !ready} onClick={() => void remove()}>Remove meal</button> : null}
    <div className="spacer" /><button className="btn" disabled={busy} onClick={onClose}>Close</button>
    {editable ? <button className="btn btn--primary" disabled={busy || !ready || !form.title.trim() || !form.date || !validServings} onClick={() => void save()}>Save meal</button> : null}
  </>}>
    {error ? <p role="alert">{error}</p> : null}
    <fieldset disabled={!editable || busy || !ready} className="meal-fields">
      <div className="form-grid">
        <Field label="Day"><input className="input" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
        <Field label="Meal"><select className="select" value={form.mealType} onChange={(e) => setForm({ ...form, mealType: e.target.value as MealPlanEntry['mealType'] })}>
          {['breakfast', 'lunch', 'dinner', 'snack'].map((meal) => <option key={meal}>{meal}</option>)}
        </select></Field>
        <Field label="What are we having?" full><input className="input" maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <Field label="Who is cooking?"><select className="select" value={form.assignedTo} onChange={(e) => setForm({ ...form, assignedTo: e.target.value })}>
          <option value="">Anyone</option>{profiles.filter((p) => p.active).map((profile) => <option key={profile.id} value={profile.id}>{profile.displayName}</option>)}
        </select></Field>
        {details ? <>
          <Field label="Original servings" hint={`Recipe says: ${details.servings || 'unspecified'}. Confirm a number to scale amounts.`}><input className="input" type="number" min="0.1" max="1000" step="any" value={form.base} onChange={(e) => setForm({ ...form, base: e.target.value })} /></Field>
          <Field label="Planned servings"><input className="input" type="number" min="0.1" max="1000" step="any" value={form.servings} onChange={(e) => setForm({ ...form, servings: e.target.value })} /></Field>
        </> : <Field label="Ingredients" full hint="One per line. Review before adding to groceries."><textarea className="textarea" value={form.ingredients} onChange={(e) => setForm({ ...form, ingredients: e.target.value })} /></Field>}
        <Field label="Meal notes" full><textarea className="textarea" maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      </div>
    </fieldset>
    {details ? <div className="meal-snapshot">
      <p className="muted">{entry ? 'Recipe saved with this meal. Changes in the Cookbook do not change these cooking details.' : 'A copy of these cooking details will be saved with the meal.'}</p>
      <h3>Ingredients</h3><ul>{rows.map((row, index) => <li key={index}>{[row.quantity, row.unit, row.name].filter(Boolean).join(' ')}{row.warning ? <small className="muted"> · {row.warning}</small> : null}</li>)}</ul>
      <h3>Directions</h3><ol>{details.instructions.map((step, index) => <li key={index}>{step}</li>)}</ol>
      <p className="muted">Directions retain the original wording. Adjust any amounts mentioned in the steps for your planned servings.</p>
      {details.notes ? <p>{details.notes}</p> : null}
      {details.sourceUrl ? <a href={details.sourceUrl} target="_blank" rel="noreferrer">{details.sourceAttribution || 'Recipe source'}</a> : null}
    </div> : null}
  </Modal>;
}

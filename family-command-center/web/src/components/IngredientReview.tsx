import { useEffect, useRef, useState } from 'react';
import type { IngredientSource, MealSource, ShoppingRow } from '../../../shared/meal-planning.js';
import { canonicalUnit, quantityNumber, reviewIngredients } from '../../../shared/meal-planning.js';
import type { GroceryItem, GroceryList } from '../../../shared/types.js';
import { api, ApiError, newIdempotencyKey } from '../lib/api.js';
import { useApp } from '../lib/store.js';
import { Field, Modal } from './ui.js';
import '../styles/meal-planning.css';

interface Lists { lists: GroceryList[]; listId: string | null; items: GroceryItem[] }
interface Transfer {
  source: IngredientSource; requestKey: string; listId: string;
  rows: { name: string; quantity: string; unit: string; mergeId?: string; mergeVersion?: number }[];
}

export function IngredientReview({ source, onClose, onSaved }: {
  source: IngredientSource; onClose: () => void; onSaved: () => void;
}) {
  const { notify } = useApp();
  const [meal, setMeal] = useState<MealSource | null>(null);
  const [lists, setLists] = useState<GroceryList[]>([]);
  const [listId, setListId] = useState('');
  const [items, setItems] = useState<GroceryItem[]>([]);
  const [rows, setRows] = useState<ShoppingRow[]>([]);
  const [base, setBase] = useState('');
  const [servings, setServings] = useState('');
  const [appliedCounts, setAppliedCounts] = useState({ base: '', servings: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [listReady, setListReady] = useState(false);
  const [attempt, setAttempt] = useState<Transfer | null>(null);
  const [revision, setRevision] = useState(0);
  const sourceKey = JSON.stringify(source);
  const listRequest = useRef(0);
  useEffect(() => {
    let active = true;
    setError(''); setListReady(false);
    void Promise.all([api.post<MealSource>('/api/meal-ingredients/preview', source), api.get<Lists>('/api/groceries')])
      .then(([preview, groceries]) => {
        if (!active) return;
        setMeal(preview); setLists(groceries.lists);
        setListId(groceries.listId ?? ''); setItems(groceries.items);
        const original = preview.baseServings ?? (/^(\d+(?:\.\d+)?)(?:\s+(?:servings?|people))?$/i.exec(preview.recipe?.servings.trim() ?? '')?.[1] ?? '');
        const planned = preview.servings ?? original;
        setBase(String(original)); setServings(String(planned));
        setAppliedCounts({ base: String(original), servings: String(planned) });
        setRows(reviewIngredients(preview.ingredients, Number(original) || null, Number(planned) || null));
        setListReady(true);
      }).catch((failure) => { if (active) setError((failure as Error).message); });
    return () => { active = false; };
  }, [sourceKey, revision]);

  async function chooseList(id: string) {
    const request = ++listRequest.current;
    setListId(id); setListReady(false); setError('');
    setRows((value) => value.map((row) => ({ ...row, mergeId: undefined, mergeVersion: undefined })));
    try {
      const result = await api.get<Lists>(`/api/groceries?listId=${encodeURIComponent(id)}`);
      if (request === listRequest.current) { setItems(result.items); setListReady(true); }
    }
    catch (failure) { if (request === listRequest.current) setError((failure as Error).message); }
  }
  function update(index: number, update: Partial<ShoppingRow>) {
    setRows((value) => value.map((row, i) => i === index ? { ...row, ...update } : row));
  }
  function candidate(row: ShoppingRow, index: number) {
    if (quantityNumber(row.quantity) === null) return undefined;
    return items.find((item) => !item.done && item.name.trim().toLowerCase() === row.name.trim().toLowerCase() &&
      canonicalUnit(item.unit ?? '') === canonicalUnit(row.unit) && quantityNumber(item.quantity ?? '') !== null &&
      !rows.some((other, i) => i !== index && other.selected && other.mergeId === item.id));
  }
  const selected = rows.filter((row) => row.selected);
  const invalid = selected.some((row) => !row.name.trim() || row.name.trim().length > 120 || row.quantity.length > 40 || row.unit.length > 20);
  const scaleChanged = base !== appliedCounts.base || servings !== appliedCounts.servings;
  async function submit() {
    const body = attempt ?? { source, requestKey: newIdempotencyKey(), listId,
      rows: selected.map(({ name, quantity, unit, mergeId, mergeVersion }) => ({ name, quantity, unit, ...(mergeId ? { mergeId, mergeVersion } : {}) })) };
    setAttempt(body); setBusy(true); setError('');
    try {
      const result = await api.post<{ added: number; merged: number }>('/api/meal-ingredients/transfer', body);
      notify(`${result.added} added · ${result.merged} combined`, 'success'); onSaved(); onClose();
    } catch (failure) {
      setError((failure as Error).message);
      // A definite rejection permits editing. An uncertain network result retries the exact request.
      if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500) setAttempt(null);
    } finally { setBusy(false); }
  }
  const locked = busy || !!attempt;
  return <Modal open onClose={() => { if (!busy) onClose(); }} title="Review ingredients" icon="cart" footer={<>
    <button className="btn btn--ghost" disabled={busy} onClick={onClose}>Cancel</button><div className="spacer" />
    <button className="btn btn--primary" disabled={busy || !meal || !listReady || !listId || !selected.length || invalid || scaleChanged} onClick={() => void submit()}>
      {attempt ? 'Retry adding' : `Add ${selected.length} to groceries`}
    </button>
  </>}>
    {error ? <div role="alert"><p>{error}</p>{!attempt ? <button className="btn btn--sm" disabled={busy} onClick={() => setRevision((value) => value + 1)}>Reload review</button> : <p>Retry to confirm this same request without adding it twice.</p>}</div> : null}
    {!meal && !error ? <p role="status">Loading ingredients…</p> : null}
    {meal ? <>
      <p><strong>{meal.title}</strong> · Uncheck anything already in your pantry. Review amounts and units before adding.</p>
      {invalid ? <p role="alert">Selected ingredients need names of 1–120 characters, amounts up to 40 characters and units up to 20 characters.</p> : null}
      <fieldset className="meal-fields" disabled={locked}>
        <Field label="Shopping list"><select className="select" value={listId} onChange={(e) => void chooseList(e.target.value)}>
          {lists.map((list) => <option value={list.id} key={list.id}>{list.name}{list.store ? ` · ${list.store}` : ''}</option>)}
        </select></Field>
        {!lists.length ? <p>Create a shopping list in Groceries first.</p> : null}
        <div className="form-grid">
          <Field label="Original servings" hint={meal.recipe ? `Recipe says: ${meal.recipe.servings || 'unspecified'}` : 'Optional for a handwritten meal.'}><input className="input" type="number" min="0.1" max="1000" step="any" value={base} onChange={(e) => setBase(e.target.value)} /></Field>
          <Field label="Planned servings" hint="For this shopping transfer. Edit the meal to change the plan."><input className="input" type="number" min="0.1" max="1000" step="any" value={servings} onChange={(e) => setServings(e.target.value)} /></Field>
        </div>
        <button className="btn btn--sm" disabled={!Number(base) || !Number(servings) || Number(base) > 1000 || Number(servings) > 1000 || Number(base) < 0 || Number(servings) < 0} onClick={() => {
          if (!window.confirm('Recalculate from the recipe amounts? This resets edits and selections in this review.')) return;
          setRows(reviewIngredients(meal.ingredients, Number(base), Number(servings)));
          setAppliedCounts({ base, servings });
        }}>Recalculate amounts</button>
        {scaleChanged ? <p role="status">Recalculate amounts to apply these serving changes before adding.</p> : null}
        <div className="ingredient-review">
          {rows.map((row, index) => {
            const match = candidate(row, index);
            const duplicate = items.some((item) => !item.done && item.name.trim().toLowerCase() === row.name.trim().toLowerCase());
            return <div className="ingredient-review__row" key={index}>
              <label className="row gap-8"><input type="checkbox" checked={row.selected} onChange={(e) => update(index, { selected: e.target.checked, mergeId: undefined, mergeVersion: undefined })} />Include ingredient {index + 1}</label>
              <div className="ingredient-review__inputs">
                <Field label="Ingredient"><input className="input" value={row.name} onChange={(e) => update(index, { name: e.target.value, mergeId: undefined, mergeVersion: undefined })} /></Field>
                <Field label="Amount"><input className="input" value={row.quantity} onChange={(e) => update(index, { quantity: e.target.value, mergeId: undefined, mergeVersion: undefined })} /></Field>
                <Field label="Unit"><input className="input" value={row.unit} onChange={(e) => update(index, { unit: e.target.value, mergeId: undefined, mergeVersion: undefined })} /></Field>
              </div>
              {row.warning ? <p className="muted">{row.warning}</p> : null}
              {row.selected && row.name.length > 120 ? <p role="alert">Shorten the ingredient name to 120 characters or less.</p> : null}
              {match ? <label className="row gap-8"><input type="checkbox" checked={row.mergeId === match.id} onChange={(e) => update(index, { mergeId: e.target.checked ? match.id : undefined, mergeVersion: e.target.checked ? match.version : undefined })} />Combine with {match.quantity} {match.unit} already on this list</label> : duplicate ? <p className="muted">Already on this list. This amount will be added as a separate item.</p> : null}
            </div>;
          })}
        </div>
      </fieldset>
    </> : null}
  </Modal>;
}

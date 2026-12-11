import { useState } from 'react';
import type { RecipeDraft, RecipeSummary } from '../../../shared/recipes.js';
import { api } from '../lib/api.js';
import { useApp } from '../lib/store.js';
import { Modal } from './ui.js';

type Preview = { id: string; draft: RecipeDraft; warnings: string[]; duplicates: RecipeSummary[] };
export function ReelcipeImporter({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { notify } = useApp();
  const [backup, setBackup] = useState<unknown>();
  const [recipes, setRecipes] = useState<Preview[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function read(file?: File) {
    setError(''); setRecipes([]); setSelected([]); setBackup(undefined);
    if (!file) return;
    if (file.size > 20_000_000) { setError('Choose a Dishweaver backup under 20 MB.'); return; }
    setBusy(true);
    try {
      const content: unknown = JSON.parse(await file.text());
      const result = await api.post<{ recipes: Preview[] }>('/api/recipes/reelcipe/preview', content);
      setBackup(content); setRecipes(result.recipes);
      setSelected(result.recipes.filter((item) => !item.duplicates.length).map((item) => item.id));
      if (!result.recipes.length) setError('This backup has no recipes.');
    } catch (failure) { setError(failure instanceof SyntaxError ? 'Choose a valid Dishweaver JSON backup.' : (failure as Error).message); }
    finally { setBusy(false); }
  }
  async function save() {
    setBusy(true); setError('');
    try {
      const result = await api.post<{ imported: number; skipped: number }>('/api/recipes/reelcipe', { backup, selectedIds: selected });
      notify(`${result.imported} recipes imported${result.skipped ? ` · ${result.skipped} duplicates skipped` : ''}`, 'success');
      onSaved(); onClose();
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <Modal open title="Import from Dishweaver (formerly Reelcipe)" icon="download" onClose={busy ? () => undefined : onClose}>
    <div className="stack gap-12">
      <p>In Dishweaver (formerly Reelcipe), choose <strong>Back up cookbook</strong> and save the JSON file. Choose it here to review and import your recipes.</p>
      <label className="field"><span>Dishweaver backup</span><input className="input" type="file" accept="application/json,.json" disabled={busy}
        onChange={(event) => void read(event.target.files?.[0])} /></label>
      <p className="muted">Ingredients keep their original wording. Cooking time and captured text are kept in notes. Saved duplicates are skipped; your existing recipes stay intact.</p>
      {error ? <p className="auth-error" role="alert">{error}</p> : null}
      {busy ? <p role="status">Working…</p> : null}
      {recipes.length ? <>
        <label><input type="checkbox" disabled={busy} checked={selected.length > 0 && selected.length === recipes.filter((item) => !item.duplicates.length).length}
          onChange={(event) => setSelected(event.target.checked ? recipes.filter((item) => !item.duplicates.length).map((item) => item.id) : [])} /> Select all new recipes</label>
        <div className="stack gap-12" style={{ maxHeight: '45vh', overflowY: 'auto' }}>
          {recipes.map(({ id, draft, warnings, duplicates }) => <div key={id}>
            <label><input type="checkbox" checked={selected.includes(id)} disabled={busy || duplicates.length > 0}
              onChange={(event) => setSelected((current) => event.target.checked ? [...current, id] : current.filter((value) => value !== id))} /> {draft.title}</label>
            {duplicates.length ? <p className="muted">Already saved: {duplicates.map((item) => item.title).join(', ')}</p> : null}
            <details><summary>Review ingredients and steps</summary>
              <p>{draft.servings} · {draft.sourceAttribution}</p>
              <ul>{draft.ingredients.map((item, index) => <li key={index}>{item.name}</li>)}</ul>
              <ol>{draft.instructions.map((step, index) => <li key={index}>{step}</li>)}</ol>
              <p style={{ whiteSpace: 'pre-wrap' }}>{draft.notes}</p>
              {warnings.map((warning) => <p key={warning}>{warning}</p>)}
            </details>
          </div>)}
        </div>
        <button className="btn btn--primary" disabled={busy || !selected.length} onClick={() => void save()}>Import {selected.length} selected recipes</button>
      </> : null}
    </div>
  </Modal>;
}

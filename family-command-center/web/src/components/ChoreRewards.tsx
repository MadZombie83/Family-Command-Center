import { useEffect, useRef, useState } from 'react';
import type { ChoreReward, RewardsData } from '../../../shared/rewards.js';
import { api, newIdempotencyKey } from '../lib/api.js';
import { useApp } from '../lib/store.js';
import { Field, Modal, Panel, Progress } from './ui.js';
import { Icon } from './Icon.js';

export function ChoreRewards() {
  const { me, readOnly, settings } = useApp();
  const [data, setData] = useState<RewardsData | null>(null);
  const [selected, setSelected] = useState('');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Partial<ChoreReward> | null>(null);
  const attempts = useRef(new Map<string, string>());

  useEffect(() => {
    if (!settings?.rewardsEnabled) return;
    const controller = new AbortController();
    void api.get<RewardsData>('/api/rewards', { signal: controller.signal }).then((next) => {
      if (controller.signal.aborted) return;
      setData(next);
      setSelected((current) => next.members.some((member) => member.profileId === current)
        ? current : next.members.find((entry) => entry.requests.some((request) => request.status === 'pending'))?.profileId ?? next.members.find((member) => member.profileId === me?.id)?.profileId ?? next.members[0]?.profileId ?? '');
    }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [revision, me?.id, settings?.rewardsEnabled]);

  useEffect(() => {
    const changed = (event: Event) => {
      const scopes = (event as CustomEvent<{ scopes?: string[] }>).detail?.scopes;
      if (scopes?.some((scope) => ['chores', 'profiles', 'settings'].includes(scope))) setRevision((value) => value + 1);
    };
    window.addEventListener('fcc:change', changed);
    return () => window.removeEventListener('fcc:change', changed);
  }, []);

  const member = data?.members.find((entry) => entry.profileId === selected);
  const canManage = data?.canManage && !readOnly;
  const activeRewards = data?.rewards.filter((reward) => reward.active) ?? [];

  async function action(run: () => Promise<unknown>) {
    setBusy(true); setError('');
    try { await run(); setRevision((value) => value + 1); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  return <div id="rewards" style={{ scrollMarginTop: 90, marginTop: 20 }}>
    <Panel title="Goals & rewards" icon="trophy" accent="amber" action={canManage ?
      <button className="btn btn--sm" onClick={() => setEditing({ title: '', description: '', cost: 10, active: true })}>
        <Icon name="plus" size={14} /> Add reward
      </button> : null}>
      {!settings?.rewardsEnabled ? <p>Points and rewards are turned off in household settings.</p> : <>
        <p className="muted">Completed chores earn points once approved when approval is required. Choose a goal, then request the reward when you have enough points.</p>
        {data && data.members.length > 1 ? <Field label="Member">
          <select className="select" value={selected} onChange={(event) => setSelected(event.target.value)}>
            {data.members.map((entry) => <option key={entry.profileId} value={entry.profileId}>{entry.name}{entry.requests.some((request) => request.status === 'pending') ? ' · request waiting' : ''}</option>)}
          </select>
        </Field> : null}
        {member ? <>
          <div className="rewards-balance">
            <div><strong>{member.available}</strong><span>Available points</span></div>
            <div><strong>{member.earned}</strong><span>Earned</span></div>
            <div><strong>{member.reserved}</strong><span>Waiting for approval</span></div>
            <div><strong>{member.spent}</strong><span>Redeemed</span></div>
          </div>
          <Field label={member.profileId === me?.id ? 'My goal' : `${member.name}’s goal`}>
            <select className="select" disabled={busy || readOnly} value={member.goal?.id ?? ''} onChange={(event) =>
              void action(() => api.put(`/api/rewards/goals/${member.profileId}`, { rewardId: event.target.value || null }))}>
              <option value="">Choose a reward to save for</option>
              {member.goal && !member.goal.active ? <option value={member.goal.id}>{member.goal.title} (archived)</option> : null}
              {activeRewards.map((reward) => <option key={reward.id} value={reward.id}>{reward.title} · {reward.cost} points</option>)}
            </select>
          </Field>
          {member.goal ? <div className="rewards-goal">
            <div className="row gap-8"><strong>{member.goal.title}</strong><div className="spacer" />
              <span>{Math.min(member.available, member.goal.cost)} / {member.goal.cost} points</span></div>
            <Progress value={Math.min(100, member.available / member.goal.cost * 100)} />
            <p className="field__hint">{!member.goal.active ? 'This reward is archived. Choose another goal.'
              : member.available >= member.goal.cost ? 'Your goal is ready to request.'
                : `${member.goal.cost - member.available} more points to reach this goal.`}</p>
          </div> : null}
          <div className="rewards-catalog">
            {data?.rewards.map((reward) => <div className={`reward-card ${reward.active ? '' : 'reward-card--archived'}`} key={reward.id}>
              <div><strong>{reward.title}</strong><p>{reward.description}</p><span>{reward.cost} points{reward.active ? '' : ' · Archived'}</span></div>
              <div className="row gap-8">
                {reward.active ? <button className="btn btn--sm" disabled={busy || readOnly || member.available < reward.cost}
                  onClick={() => void action(async () => {
                    const attempt = member.profileId + ':' + reward.id;
                    if (!attempts.current.has(attempt)) attempts.current.set(attempt, newIdempotencyKey());
                    await api.post('/api/rewards/requests', { profileId: member.profileId, rewardId: reward.id,
                      version: reward.version, requestKey: attempts.current.get(attempt) });
                    attempts.current.delete(attempt);
                  })}>Request reward</button> : null}
                {canManage ? <button className="btn btn--sm btn--ghost" onClick={() => setEditing(reward)}>Edit</button> : null}
              </div>
            </div>)}
          </div>
          {!activeRewards.length ? <p>A parent can add rewards such as choosing movie night or an extra game session.</p> : null}
          <h3 className="section-title">Reward requests</h3>
          {!member.requests.length ? <p className="muted">No reward requests yet.</p> : null}
          {member.requests.map((request) => <div className="setting-row" key={request.id}>
            <div><strong>{request.title}</strong><p className="muted">{request.cost} points · {request.status} · {new Date(request.requestedAt).toLocaleDateString()}</p></div>
            {request.status === 'pending' ? <div className="row gap-8">
              {canManage ? <>
                <button className="btn btn--sm btn--primary" disabled={busy} onClick={() => void action(() =>
                  api.post(`/api/rewards/requests/${request.id}/review`, { status: 'approved', version: request.version }))}>Approve</button>
                <button className="btn btn--sm" disabled={busy} onClick={() => void action(() =>
                  api.post(`/api/rewards/requests/${request.id}/review`, { status: 'declined', version: request.version }))}>Decline</button>
              </> : null}
              {!readOnly && member.profileId === me?.id ? <button className="btn btn--sm btn--ghost" disabled={busy} onClick={() => void action(() =>
                api.post(`/api/rewards/requests/${request.id}/review`, { status: 'cancelled', version: request.version }))}>Cancel request</button> : null}
            </div> : null}
          </div>)}
        </> : null}
        {error ? <p className="auth-error" role="alert">{error}</p> : null}
      </>}
    </Panel>
    {editing && canManage ? <RewardEditor initial={editing} onClose={() => setEditing(null)} onSaved={() => {
      setEditing(null); setRevision((value) => value + 1);
    }} /> : null}
  </div>;
}

function RewardEditor({ initial, onClose, onSaved }: {
  initial: Partial<ChoreReward>; onClose: () => void; onSaved: () => void;
}) {
  const [title, setTitle] = useState(initial.title ?? '');
  const [description, setDescription] = useState(initial.description ?? '');
  const [cost, setCost] = useState(String(initial.cost ?? 10));
  const [active, setActive] = useState(initial.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const remove = () => {
    if (!initial.id) return;
    if (!window.confirm(`Delete reward “${initial.title || title}”? Existing requests keep their saved titles and points.`)) return;
    setBusy(true); setError('');
    void api.del(`/api/rewards/${encodeURIComponent(initial.id)}?version=${initial.version}`)
      .then(onSaved)
      .catch((failure: Error) => setError(failure.message))
      .finally(() => setBusy(false));
  };
  return <Modal open title={initial.id ? 'Edit reward' : 'Add reward'} icon="trophy" onClose={busy ? () => undefined : onClose} footer={<>
    {initial.id ? <button className="btn btn--danger" type="button" disabled={busy} onClick={remove} data-focusable>
      <Icon name="trash" size={14} /> Delete reward
    </button> : null}
    <div className="spacer" />
    <button className="btn btn--ghost" type="button" disabled={busy} onClick={onClose} data-focusable>Cancel</button>
    <button className="btn btn--primary" disabled={busy || !title.trim()} type="submit" form="reward-editor" data-focusable>
      {busy ? 'Saving…' : 'Save reward'}
    </button>
  </>}>
    <form id="reward-editor" className="stack gap-12" onSubmit={(event) => {
      event.preventDefault(); setBusy(true); setError('');
      const body = { title, description, cost: Number(cost), active, version: initial.version };
      const save = initial.id ? api.put('/api/rewards/' + initial.id, body) : api.post('/api/rewards', body);
      void save.then(onSaved).catch((failure: Error) => setError(failure.message)).finally(() => setBusy(false));
    }}>
      <Field label="Reward"><input className="input" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required autoFocus placeholder="Choose movie night" /></Field>
      <Field label="Points needed"><input className="input" type="number" value={cost} min={1} max={1000000} required onChange={(event) => setCost(event.target.value)} /></Field>
      <Field label="Description"><textarea className="textarea" value={description} maxLength={1000} onChange={(event) => setDescription(event.target.value)} /></Field>
      {initial.id ? <label className="row gap-8"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /> Available to request</label> : null}
      <p className="field__hint">Points are reserved when requested. A parent approves or declines each request. Existing requests keep the reward and points shown when requested.</p>
      {error ? <p className="auth-error" role="alert">{error}</p> : null}
    </form>
  </Modal>;
}

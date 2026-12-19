import { all, get, run, tx } from '../db.js';
import { newId } from '../lib/ids.js';
import { nowIso } from '../lib/time.js';
import { ApiError } from '../lib/http.js';
import type { ChoreReward, RewardMember, RewardRequest } from '../../shared/rewards.js';

const CATALOG = 'id, title, description, cost, active, version';
const REQUESTS = `id, profile_id AS profileId, reward_id AS rewardId, title, description, cost,
  status, requested_at AS requestedAt, reviewed_at AS reviewedAt, version`;

export function rewardCatalog(householdId: string, includeArchived: boolean): ChoreReward[] {
  return all<Omit<ChoreReward, 'active'> & { active: number }>(
    `SELECT ${CATALOG} FROM chore_rewards WHERE household_id = ? ${includeArchived ? '' : 'AND active = 1'}
     ORDER BY active DESC, cost, title COLLATE NOCASE`, householdId,
  ).map((row) => ({ ...row, active: row.active === 1 }));
}

export function pointBalance(householdId: string, profileId: string) {
  const earned = get<{ points: number }>(
    `SELECT COALESCE(SUM(a.points), 0) AS points FROM chore_assignments a
      JOIN chores c ON c.id = a.chore_id
      WHERE c.household_id = ? AND a.profile_id = ? AND a.status = 'done'`, householdId, profileId,
  )!.points;
  const totals = get<{ spent: number; reserved: number }>(
    `SELECT COALESCE(SUM(CASE WHEN status = 'approved' THEN cost ELSE 0 END), 0) AS spent,
      COALESCE(SUM(CASE WHEN status = 'pending' THEN cost ELSE 0 END), 0) AS reserved
      FROM reward_requests WHERE household_id = ? AND profile_id = ?`, householdId, profileId,
  )!;
  return { earned, ...totals, available: Math.max(0, earned - totals.spent - totals.reserved) };
}

export function activeRewardMember(householdId: string, profileId: string) {
  const row = get<{ id: string; display_name: string }>(
    "SELECT id, display_name FROM profiles WHERE household_id = ? AND id = ? AND active = 1 AND role != 'guest'",
    householdId, profileId,
  );
  if (!row) throw ApiError.badRequest('Choose an active household member.');
  return row;
}

export function rewardMembers(householdId: string, profileId?: string): RewardMember[] {
  const members = all<{ id: string; name: string }>(
    `SELECT id, display_name AS name FROM profiles WHERE household_id = ? AND active = 1 AND role != 'guest'
      ${profileId ? 'AND id = ?' : ''} ORDER BY sort_order, display_name`,
    householdId, ...(profileId ? [profileId] : []),
  );
  return members.map((member) => {
    const goal = get<Pick<ChoreReward, 'id' | 'title' | 'cost'> & { active: number }>(
      `SELECT r.id, r.title, r.cost, r.active FROM reward_goals g JOIN chore_rewards r ON r.id = g.reward_id
       WHERE g.household_id = ? AND g.profile_id = ?`, householdId, member.id,
    );
    return {
      profileId: member.id, name: member.name, ...pointBalance(householdId, member.id),
      goal: goal ? { ...goal, active: goal.active === 1 } : null,
      requests: all<RewardRequest>(`SELECT ${REQUESTS} FROM reward_requests WHERE household_id = ? AND profile_id = ?
        ORDER BY requested_at DESC, id DESC`, householdId, member.id),
    };
  });
}

export function saveReward(householdId: string, profileId: string,
  draft: Pick<ChoreReward, 'title' | 'description' | 'cost' | 'active'>, id?: string, version?: number): ChoreReward {
  return tx(() => {
    const rewardId = id ?? newId('rwd');
    const now = nowIso();
    if (id) {
      const current = get<ChoreReward>(`SELECT ${CATALOG} FROM chore_rewards WHERE household_id = ? AND id = ?`, householdId, id);
      if (!current) throw ApiError.notFound('That reward is no longer available.');
      if (current.version !== version) throw ApiError.conflict('This reward changed. Reload it before editing.');
      run(`UPDATE chore_rewards SET title = ?, description = ?, cost = ?, active = ?, updated_at = ?, version = version + 1
        WHERE household_id = ? AND id = ?`,
      draft.title, draft.description, draft.cost, draft.active ? 1 : 0, now, householdId, id);
    } else {
      run(`INSERT INTO chore_rewards (id, household_id, title, description, cost, active, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      rewardId, householdId, draft.title, draft.description, draft.cost, draft.active ? 1 : 0, profileId, now, now);
    }
    return rewardCatalog(householdId, true).find((reward) => reward.id === rewardId)!;
  });
}

export function deleteReward(householdId: string, id: string, version: number): void {
  tx(() => {
    const current = get<ChoreReward>(`SELECT ${CATALOG} FROM chore_rewards WHERE household_id = ? AND id = ?`, householdId, id);
    if (!current) throw ApiError.notFound('That reward is no longer available.');
    if (current.version !== version) throw ApiError.conflict('This reward changed. Reload it before deleting.');
    run('DELETE FROM reward_goals WHERE household_id = ? AND reward_id = ?', householdId, id);
    run('DELETE FROM chore_rewards WHERE household_id = ? AND id = ?', householdId, id);
  });
}

export function setRewardGoal(householdId: string, profileId: string, rewardId: string | null): void {
  tx(() => {
    activeRewardMember(householdId, profileId);
    if (!rewardId) {
      run('DELETE FROM reward_goals WHERE household_id = ? AND profile_id = ?', householdId, profileId);
      return;
    }
    if (!get('SELECT id FROM chore_rewards WHERE household_id = ? AND id = ? AND active = 1', householdId, rewardId)) {
      throw ApiError.badRequest('Choose an available reward for this goal.');
    }
    run(`INSERT INTO reward_goals (profile_id, household_id, reward_id, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(profile_id) DO UPDATE SET reward_id = excluded.reward_id, updated_at = excluded.updated_at`,
    profileId, householdId, rewardId, nowIso());
  });
}

export function requestReward(householdId: string, profileId: string, rewardId: string,
  version: number, requestKey: string): RewardRequest {
  return tx(() => {
    activeRewardMember(householdId, profileId);
    const existing = get<RewardRequest>(`SELECT ${REQUESTS} FROM reward_requests
      WHERE household_id = ? AND profile_id = ? AND request_key = ?`, householdId, profileId, requestKey);
    if (existing) {
      if (existing.rewardId !== rewardId) throw ApiError.conflict('That request key belongs to another reward.');
      return existing;
    }
    const reward = get<ChoreReward>(`SELECT ${CATALOG} FROM chore_rewards WHERE household_id = ? AND id = ? AND active = 1`,
      householdId, rewardId);
    if (!reward) throw ApiError.notFound('That reward is no longer available.');
    if (reward.version !== version) throw ApiError.conflict('This reward changed. Review its current points before requesting it.');
    if (pointBalance(householdId, profileId).available < reward.cost) {
      throw ApiError.badRequest('There are not enough available points for this reward.');
    }
    const id = newId('rrq');
    run(`INSERT INTO reward_requests
      (id, household_id, profile_id, reward_id, title, description, cost, request_key, requested_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, householdId, profileId, reward.id, reward.title, reward.description, reward.cost, requestKey, nowIso());
    return get<RewardRequest>(`SELECT ${REQUESTS} FROM reward_requests WHERE id = ?`, id)!;
  });
}

export function reviewRewardRequest(householdId: string, actorId: string, id: string,
  status: 'approved' | 'declined' | 'cancelled', version: number, canManage: boolean): RewardRequest {
  return tx(() => {
    const request = get<RewardRequest>(`SELECT ${REQUESTS} FROM reward_requests WHERE household_id = ? AND id = ?`, householdId, id);
    if (!request) throw ApiError.notFound('That reward request is no longer available.');
    if (status === 'cancelled' ? request.profileId !== actorId && !canManage : !canManage) {
      throw ApiError.forbidden('A parent must review reward requests.');
    }
    if (request.status !== 'pending') {
      if (request.status === status) return request;
      throw ApiError.conflict('That reward request has already been reviewed.');
    }
    if (request.version !== version) throw ApiError.conflict('This request changed. Reload it before reviewing.');
    if (status === 'approved') {
      const balance = pointBalance(householdId, request.profileId);
      if (balance.earned < balance.spent + balance.reserved) {
        throw ApiError.badRequest('Approved chore points have changed. Wait for enough points or decline this request.');
      }
    }
    run(`UPDATE reward_requests SET status = ?, reviewed_at = ?, reviewed_by = ?, version = version + 1
      WHERE household_id = ? AND id = ?`, status, nowIso(), actorId, householdId, id);
    return get<RewardRequest>(`SELECT ${REQUESTS} FROM reward_requests WHERE id = ?`, id)!;
  });
}

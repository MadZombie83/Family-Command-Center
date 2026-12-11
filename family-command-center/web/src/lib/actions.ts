import { ApiError } from './api.js';
import type { useApp } from './store.js';

type Mutate = ReturnType<typeof useApp>['mutate'];

/**
 * Tick a chore off. The server decides whether it goes straight to done or waits
 * for a parent, so the client just reports completion.
 */
export async function completeChore(mutate: Mutate, assignmentId: string): Promise<void> {
  await mutate('POST', `/api/assignments/${assignmentId}/status`, { status: 'awaiting_approval' });
}

export async function approveChore(mutate: Mutate, assignmentId: string): Promise<void> {
  await mutate('POST', `/api/assignments/${assignmentId}/status`, { status: 'done' });
}

export async function rejectChore(mutate: Mutate, assignmentId: string, reason: string): Promise<void> {
  await mutate('POST', `/api/assignments/${assignmentId}/status`, { status: 'rejected', reason });
}

export async function reopenChore(mutate: Mutate, assignmentId: string): Promise<void> {
  await mutate('POST', `/api/assignments/${assignmentId}/status`, { status: 'todo' });
}

export function isConflict(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409;
}

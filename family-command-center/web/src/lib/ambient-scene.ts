/**
 * One ambient renderer at a time.
 *
 * The dashboard mounts a fixed, full-viewport weather/seasonal canvas above the
 * app. The Kiosk Studio Weather page draws its own canvas inside the weather
 * panel so precipitation stays on the approved photograph instead of falling
 * over the clock, header and footer. When that local scene is mounted, the
 * global layer yields: it stops its loop and hides its canvas. Releasing the
 * claim restores the dashboard exactly as it was.
 *
 * Claims are keyed by owner, so a remount (React Strict Mode, navigating away
 * and back) cannot leave the global layer hidden. This is deliberately a tiny
 * module rather than a DOM query: the owner and the listener never need to
 * know which component tree they live in.
 */

type Listener = (yielded: boolean) => void;

const owners = new Set<string>();
const listeners = new Set<Listener>();
let yielded = false;

function notify(): void {
  const next = owners.size > 0;
  if (next === yielded) return;
  yielded = next;
  for (const listener of listeners) listener(yielded);
}

/** Claim the ambient scene. The returned function releases the claim. */
export function claimAmbientScene(owner: string): () => void {
  owners.add(owner);
  notify();
  return () => {
    owners.delete(owner);
    notify();
  };
}

export function ambientSceneYielded(): boolean {
  return yielded;
}

/**
 * Subscribe to the claim state. The listener is called once with the current
 * state so a late subscriber does not miss an already-active claim.
 */
export function onAmbientSceneYield(listener: Listener): () => void {
  listeners.add(listener);
  listener(yielded);
  return () => {
    listeners.delete(listener);
  };
}

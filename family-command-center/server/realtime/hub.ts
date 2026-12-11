/**
 * Server-sent-events hub. Clients subscribe once, then refetch only the scopes
 * that changed. SSE keeps the footprint tiny (one idle HTTP response) and works
 * through the household's local network without extra ports or protocols.
 */

export type Scope =
  | 'dashboard'
  | 'calendar'
  | 'chores'
  | 'groceries'
  | 'recipes'
  | 'bills'
  | 'trips'
  | 'profiles'
  | 'settings'
  | 'messages'
  | 'alerts'
  | 'frame'
  | 'notifications';

interface Client {
  id: string;
  active: () => boolean;
  write: (chunk: string) => void;
  close: () => void;
  heartbeat: NodeJS.Timeout;
}

let clients = new Map<string, Client>();
let nextId = 1;

export function addClient(
  active: () => boolean,
  write: (chunk: string) => void,
  close: () => void,
): string {
  const id = `sse_${nextId++}`;
  const heartbeat = setInterval(() => send(id, ': ping\n\n'), 25_000);
  heartbeat.unref?.();
  clients.set(id, { id, active, write, close, heartbeat });
  return id;
}

export function removeClient(id: string): void {
  const client = clients.get(id);
  if (!client) return;
  clearInterval(client.heartbeat);
  clients.delete(id);
}

export function clientCount(): number {
  return clients.size;
}

function send(id: string, message: string): void {
  const client = clients.get(id);
  if (!client) return;
  try {
    if (client.active()) {
      client.write(message);
      return;
    }
    client.close();
  } catch {
    // A closed socket may already have removed the client.
  }
  removeClient(id);
}

export function broadcast(payload: { scopes: Scope[]; rev: number; actorId?: string; kind?: string; ids?: string[] }): void {
  const message = `event: change\ndata: ${JSON.stringify({ ...payload, at: new Date().toISOString() })}\n\n`;
  for (const id of clients.keys()) send(id, message);
}

export function closeAll(): void {
  for (const client of clients.values()) {
    clearInterval(client.heartbeat);
    try {
      client.close();
    } catch {
      /* ignore */
    }
  }
  clients.clear();
}

import { api } from './api.js';

/**
 * Browser Web Push setup for closed-app delivery.
 *
 * The household server generates the VAPID key pair. This browser registers
 * with its own push service (Google, Mozilla or Apple), and FCC stores only the
 * resulting endpoint and public encryption keys against the signed-in session.
 * Notification text is encrypted for this browser before it is sent.
 */
export interface PushState {
  supported: boolean;
  subscribed: boolean;
  reason?: string;
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    window.isSecureContext === true
  );
}

function urlBase64ToUint8Array(value: string): Uint8Array {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index);
  return output;
}

let syncing: Promise<PushState> | null = null;

export async function syncPushSubscription(): Promise<PushState> {
  if (!pushSupported()) return { supported: false, subscribed: false, reason: 'unsupported' };
  if (Notification.permission !== 'granted') return { supported: true, subscribed: false, reason: 'permission' };
  if (syncing) return syncing;
  const work = (async (): Promise<PushState> => {
    try {
      if (typeof navigator.serviceWorker.getRegistration !== 'function') {
        return { supported: false, subscribed: false, reason: 'unsupported' };
      }
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.pushManager) return { supported: true, subscribed: false, reason: 'no-service-worker' };
      const config = await api.get<{ publicKey?: string }>('/api/push/config');
      if (!config.publicKey) return { supported: true, subscribed: false, reason: 'no-key' };
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(config.publicKey) as BufferSource,
        });
      }
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        return { supported: true, subscribed: false, reason: 'invalid-subscription' };
      }
      await api.post('/api/push/subscribe', {
        endpoint: json.endpoint,
        expirationTime: json.expirationTime ?? null,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      });
      return { supported: true, subscribed: true };
    } catch (err) {
      return { supported: true, subscribed: false, reason: err instanceof Error ? err.message : 'error' };
    }
  })();
  syncing = work;
  try {
    return await work;
  } finally {
    if (syncing === work) syncing = null;
  }
}

/** Ask the server to push a test alert to this profile's signed-in browsers. */
export async function sendPushTest(): Promise<number> {
  const result = await api.post<{ sent?: number }>('/api/push/test', {});
  return typeof result.sent === 'number' ? result.sent : 0;
}

import { useEffect, useRef } from 'react';
import type { AppNotification } from '../../../shared/types.js';
import { notificationPermission, showNotification } from './notifications.js';
import { pushSupported, syncPushSubscription } from './push.js';
import { useApp, useResource } from './store.js';

interface NotificationFeed {
  notifications: AppNotification[];
  unread: number;
}

/**
 * Turns household notifications (chores, bills, event reminders, the test
 * alert) into system notifications on this device while a screen is open.
 *
 * The first load only primes what is already known so a page refresh never
 * replays yesterday's reminders as new alerts. Delivery still depends on the
 * platform: a granted permission is the only thing we can verify here, and the
 * Android shell reports its own channel state through the same helper.
 */
export function useDeviceNotifications() {
  const { status } = useApp();
  const { data } = useResource<NotificationFeed>(status === 'ready' ? '/api/notifications' : null, [], {
    scopes: ['notifications'],
    pollMs: 60_000,
  });
  const seen = useRef<Set<string>>(new Set());
  const primed = useRef(false);
  const pushReady = useRef(false);

  // Keep this browser's push subscription tied to the signed-in session. When
  // push is active, the service worker shows the notification once, so the
  // open page must not create a second local copy.
  useEffect(() => {
    if (status !== 'ready' || notificationPermission() !== 'granted' || !pushSupported()) return;
    let active = true;
    const sync = () => {
      void syncPushSubscription().then((state) => {
        if (active) pushReady.current = state.subscribed;
      });
    };
    const onPermission = () => {
      if (notificationPermission() === 'granted') sync();
    };
    sync();
    if (document.readyState !== 'complete') window.addEventListener('load', sync, { once: true });
    window.addEventListener('fcc:notification-permission', onPermission);
    return () => {
      active = false;
      window.removeEventListener('load', sync);
      window.removeEventListener('fcc:notification-permission', onPermission);
    };
  }, [status]);

  useEffect(() => {
    if (!data) return;
    const granted = notificationPermission() === 'granted';
    if (!primed.current || !granted) {
      primed.current = true;
      for (const item of data.notifications) seen.current.add(item.id);
      return;
    }
    // Newest first: show the top new unread item, mark the rest as seen so a
    // burst of reminders does not fill the notification shade.
    for (const item of data.notifications) {
      if (seen.current.has(item.id)) continue;
      seen.current.add(item.id);
      if (!item.readAt && !pushReady.current) showNotification(item.title, item.body ?? '');
    }
    if (seen.current.size > 400) seen.current = new Set([...seen.current].slice(-200));
  }, [data]);
}

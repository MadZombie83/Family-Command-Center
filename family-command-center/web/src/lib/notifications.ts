import { androidBridge } from './native.js';

/**
 * One notification entry point for every device. Browsers use the Web
 * Notifications API; the Android WebView build has no working one, so the
 * shell exposes the same three calls over its JavaScript bridge. Nothing here
 * promises delivery: `showNotification` reports whether the platform took it.
 */
export type NotifyPermission = 'granted' | 'denied' | 'default' | 'unsupported';

declare global {
  interface Window {
    fccNotifyPermission?: (state: string) => void;
  }
}

let pending: Promise<NotifyPermission> | null = null;

function normalise(value: string | null | undefined): NotifyPermission {
  return value === 'granted' ? 'granted' : value === 'denied' ? 'denied' : value === 'default' ? 'default' : 'unsupported';
}

export function notificationsSupported(): boolean {
  const bridge=androidBridge();
  if (bridge) return !!(bridge.requestNotifyPermission&&bridge.notificationPermission&&bridge.showNotification);
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function notificationPermission(): NotifyPermission {
  const bridge = androidBridge();
  if (bridge?.notificationPermission) {
    try {
      return normalise(bridge.notificationPermission());
    } catch {
      return 'unsupported';
    }
  }
  if(bridge)return 'unsupported';
  if (typeof window !== 'undefined' && 'Notification' in window) return normalise(Notification.permission);
  return 'unsupported';
}

export function requestNotifications(): Promise<NotifyPermission> {
  const bridge = androidBridge();
  if(bridge&&!notificationsSupported())return Promise.resolve('unsupported');
  if (bridge?.requestNotifyPermission) {
    if (notificationPermission() === 'granted') return Promise.resolve('granted');
    if(pending)return pending;
    // Publish before invoking the bridge; test bridges can answer synchronously.
    let resolve!:(state:NotifyPermission)=>void;
    const promise=new Promise<NotifyPermission>(done=>{resolve=done;});
    pending=promise;
    let timer:number;
      // The native side answers through window.fccNotifyPermission once the
      // Android dialog closes; a timeout covers a dialog dismissed silently.
      const settle = (state: NotifyPermission) => {
        if(pending!==promise)return;
        pending = null;
        window.clearTimeout(timer);
        window.fccNotifyPermission = undefined;
        resolve(state);
        window.dispatchEvent(new Event('fcc:notification-permission'));
      };
      window.fccNotifyPermission = (state: string) => settle(normalise(state));
      timer=window.setTimeout(()=>settle(notificationPermission()),90_000);
      try {
        bridge.requestNotifyPermission?.();
      } catch {
        settle('unsupported');
      }
    return promise;
  }
  if(bridge)return Promise.resolve('unsupported');
  if (typeof window !== 'undefined' && 'Notification' in window) {
    return Notification.requestPermission().then((result) => normalise(result)).catch(()=>'unsupported');
  }
  return Promise.resolve('unsupported');
}

export function showNotification(title: string, body: string): boolean {
  const bridge = androidBridge();
  if (bridge?.showNotification) {
    if (notificationPermission() !== 'granted') return false;
    try {
      // Old bridges returned void; current shells return whether Android
      // accepted the request. This does not claim the user saw the alert.
      return bridge.showNotification(title, body)!==false;
    } catch {
      return false;
    }
  }
  if(bridge)return false;
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, { body, tag: 'fcc-device' });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function openNotificationSettings():boolean {
  const bridge=androidBridge();
  if(!bridge?.openNotificationSettings)return false;
  try{bridge.openNotificationSettings();return true;}catch{return false;}
}

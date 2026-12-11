/**
 * Hooks exposed by the Android WebView shell. The browser build has no bridge,
 * so every feature that uses it must stay optional.
 */
export interface AndroidBridge {
  savedServer(): string;
  changeServer(): void;
  scanQr?(): void;
  /** Present in builds that ship the native notification channel. */
  notificationPermission?(): string;
  requestNotifyPermission?(): void;
  showNotification?(title: string, body: string): boolean | void;
  openNotificationSettings?(): void;
}

export function androidBridge(): AndroidBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { FCCAndroid?: Partial<AndroidBridge> }).FCCAndroid;
  return bridge && typeof bridge.changeServer === 'function' ? (bridge as AndroidBridge) : null;
}

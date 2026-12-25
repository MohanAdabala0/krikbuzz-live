import { api, RequestError } from './api.js';
import { load, save } from './saved.js';

export type AlertsState = 'unsupported' | 'needs-install' | 'blocked' | 'off' | 'on';

const isIphone = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
/** Safari must show every alert, even over the open page. See sw.js. */
export const showsWhileOpen = /AppleWebKit/.test(navigator.userAgent) && !/Chrom(e|ium)\//.test(navigator.userAgent);
export const installed = () => matchMedia('(display-mode: standalone)').matches;

/** When alerts end, or null if they are off. */
export const alertsUntil = (): Date | null => {
  const until = load<string>('alerts');
  return until && Date.parse(until) > Date.now() ? new Date(until) : null;
};

export function alertsState(): AlertsState {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    // An iPhone offers notifications only to sites on its Home Screen.
    return isIphone && !installed() ? 'needs-install' : 'unsupported';
  }
  if (Notification.permission === 'denied') return 'blocked';
  return alertsUntil() ? 'on' : 'off';
}

const WANTED_FOR_MS = 10 * 60_000;
/** The fan asked for alerts a moment ago, but the browser has not allowed them yet. */
export const stillWanted = () => Date.now() - (load<number>('alerts-wanted') ?? 0) < WANTED_FOR_MS;

/** Calls back when the fan changes the permission in the browser's own menus. Returns a way to stop. */
export function onPermissionChange(tell: () => void): () => void {
  let status: PermissionStatus | null = null;
  let stopped = false;
  navigator.permissions?.query({ name: 'notifications' }).then((s) => {
    if (!stopped) { status = s; s.addEventListener('change', tell); }
  }, () => { /* Some browsers cannot say. The button still works. */ });
  return () => { stopped = true; status?.removeEventListener('change', tell); };
}

/** Returns false if the browser has not allowed alerts, which may still happen later. */
export async function turnOn(): Promise<boolean> {
  save('alerts-wanted', Date.now());
  // Ask only now, after the fan tapped the button. A question out of nowhere mostly gets a no.
  // Chrome on Android may show a small prompt that goes away by itself, so "default" is not a no.
  if (await Notification.requestPermission() !== 'granted') return false;
  const registration = await navigator.serviceWorker.ready;
  let subscription: PushSubscription;
  try {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true, applicationServerKey: (await api.pushKey()).publicKey,
    });
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(0, 'PUSH', 'Your browser could not turn on alerts. Try again, or use Chrome.');
  }
  save('alerts', (await api.alertsOn(subscription.toJSON())).until);
  save('alerts-wanted', null);
  return true;
}

export async function turnOff(): Promise<void> {
  save('alerts', null);
  const subscription = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (!subscription) return;
  await subscription.unsubscribe();
  await api.alertsOff(subscription.endpoint);
}

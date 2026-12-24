import { api, RequestError } from './api.js';
import { load, save } from './saved.js';

export type AlertsState = 'unsupported' | 'needs-install' | 'blocked' | 'off' | 'on';

const isIphone = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => matchMedia('(display-mode: standalone)').matches;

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

export async function turnOn(): Promise<void> {
  // Ask only now, after the fan tapped the button. A question out of nowhere mostly gets a no.
  if (await Notification.requestPermission() !== 'granted') {
    throw new RequestError(0, 'BLOCKED', 'Your browser blocked alerts. You can allow them in its settings for this site.');
  }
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
}

export async function turnOff(): Promise<void> {
  save('alerts', null);
  const subscription = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (!subscription) return;
  await subscription.unsubscribe();
  await api.alertsOff(subscription.endpoint);
}

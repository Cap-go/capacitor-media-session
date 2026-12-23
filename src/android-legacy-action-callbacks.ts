import type { MediaSessionAction } from './definitions';

const androidLegacyCallbackIds = new Map<MediaSessionAction, string>();
const androidLegacyRegistrationTurn = new Map<MediaSessionAction, Promise<void>>();

export function runAndroidLegacyActionTurn(action: MediaSessionAction, work: () => Promise<void>): Promise<void> {
  const previous = androidLegacyRegistrationTurn.get(action) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(work);
  androidLegacyRegistrationTurn.set(action, next);
  return next;
}

export function forgetAndroidLegacyActionCallback(action: MediaSessionAction): void {
  androidLegacyCallbackIds.delete(action);
}

export function releaseAndroidLegacyActionCallback(action: MediaSessionAction): void {
  forgetAndroidLegacyActionCallback(action);
}

export function trackAndroidLegacyActionCallback(action: MediaSessionAction, callbackId: unknown): void {
  if (typeof callbackId !== 'string' || callbackId === '' || callbackId === '-1') {
    return;
  }
  androidLegacyCallbackIds.set(action, callbackId);
}

export async function trackAndroidLegacyActionCallbackFromRegistration(
  action: MediaSessionAction,
  registration: unknown,
): Promise<void> {
  const resolved = await Promise.resolve(registration as PromiseLike<unknown>);
  trackAndroidLegacyActionCallback(action, resolved);
}

export function androidLegacyCallbackCountForTesting(): number {
  return androidLegacyCallbackIds.size;
}

export function resetAndroidLegacyRegistrationTurnForTesting(): void {
  androidLegacyRegistrationTurn.clear();
  androidLegacyCallbackIds.clear();
}

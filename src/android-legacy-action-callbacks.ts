import { releaseCapacitorPluginCallbackId } from './capacitor-plugin-callback-release';
import type { MediaSessionAction } from './definitions';

type LegacyCallbackRelease = () => void | Promise<void>;

const androidLegacyCallbackReleases = new Map<MediaSessionAction, LegacyCallbackRelease>();
const androidLegacyRegistrationTurn = new Map<MediaSessionAction, Promise<void>>();

export function runAndroidLegacyActionTurn(
  action: MediaSessionAction,
  work: () => Promise<void>,
): Promise<void> {
  const previous = androidLegacyRegistrationTurn.get(action) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(work);
  androidLegacyRegistrationTurn.set(action, next);
  return next;
}

export async function releaseAndroidLegacyActionCallback(action: MediaSessionAction): Promise<void> {
  const release = androidLegacyCallbackReleases.get(action);
  androidLegacyCallbackReleases.delete(action);
  if (release) {
    await Promise.resolve(release());
  }
}

export function trackAndroidLegacyActionCallback(action: MediaSessionAction, callbackId: unknown): void {
  if (typeof callbackId !== 'string' || callbackId === '' || callbackId === '-1') {
    return;
  }
  androidLegacyCallbackReleases.set(action, () => {
    releaseCapacitorPluginCallbackId(callbackId, 'setActionHandler');
  });
}

export async function trackAndroidLegacyActionCallbackFromRegistration(
  action: MediaSessionAction,
  registration: unknown,
): Promise<void> {
  const resolved = await Promise.resolve(registration as PromiseLike<unknown>);
  if (
    resolved != null &&
    typeof resolved === 'object' &&
    'remove' in resolved &&
    typeof (resolved as { remove?: unknown }).remove === 'function'
  ) {
    const remove = (resolved as { remove: () => void | Promise<void> }).remove.bind(resolved);
    androidLegacyCallbackReleases.set(action, remove);
    return;
  }
  trackAndroidLegacyActionCallback(action, resolved);
}

export function androidLegacyCallbackCountForTesting(): number {
  return androidLegacyCallbackReleases.size;
}

export function resetAndroidLegacyRegistrationTurnForTesting(): void {
  androidLegacyRegistrationTurn.clear();
  androidLegacyCallbackReleases.clear();
}

export function peekAndroidLegacyReleaseForTesting(action: MediaSessionAction): LegacyCallbackRelease | undefined {
  return androidLegacyCallbackReleases.get(action);
}

export function androidLegacyCallbackIdReleaseUsesCapacitorRemoveListenerForTesting(callbackId: string): void {
  releaseCapacitorPluginCallbackId(callbackId, 'setActionHandler');
}
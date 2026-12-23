import { androidLegacyCallbackReleases, androidLegacyRegistrationTurn } from '../action-handler-state';
import { releaseCapacitorPluginCallbackId } from '../capacitor-plugin-callback-release';
import type { MediaSessionAction } from '../definitions';

export function clearAndroidLegacyRegistrationTurn(): void {
  androidLegacyRegistrationTurn.clear();
  androidLegacyCallbackReleases.clear();
}

export function peekAndroidLegacyRelease(action: MediaSessionAction): (() => void | Promise<void>) | undefined {
  return androidLegacyCallbackReleases.get(action);
}

export function androidLegacyCallbackReleaseCount(): number {
  return androidLegacyCallbackReleases.size;
}

export function releaseCapacitorSetActionHandlerCallbackId(callbackId: string): void {
  releaseCapacitorPluginCallbackId(callbackId, 'setActionHandler');
}

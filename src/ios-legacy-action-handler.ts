import type { MediaSessionAction } from './definitions';

const legacyIosNativeRegisteredActions = new Set<MediaSessionAction>();

export function resetLegacyIosNativeRegistrationForTesting(): void {
  legacyIosNativeRegisteredActions.clear();
}

export function shouldRegisterLegacyIosNativeTarget(action: MediaSessionAction, enabled: boolean): boolean {
  if (!enabled) {
    legacyIosNativeRegisteredActions.delete(action);
    return false;
  }
  if (legacyIosNativeRegisteredActions.has(action)) {
    return false;
  }
  legacyIosNativeRegisteredActions.add(action);
  return true;
}

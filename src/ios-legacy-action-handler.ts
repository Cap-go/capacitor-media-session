import type { MediaSessionAction } from './definitions';

const legacyIosNativeRegisteredActions = new Set<MediaSessionAction>();

export function resetLegacyIosNativeRegistrationForTesting(): void {
  legacyIosNativeRegisteredActions.clear();
}

export function clearLegacyIosNativeTargetRegistered(action: MediaSessionAction): void {
  legacyIosNativeRegisteredActions.delete(action);
}

export function shouldAttemptLegacyIosNativeTarget(action: MediaSessionAction, enabled: boolean): boolean {
  if (!enabled) {
    clearLegacyIosNativeTargetRegistered(action);
    return false;
  }
  return !legacyIosNativeRegisteredActions.has(action);
}

export function markLegacyIosNativeTargetRegistered(action: MediaSessionAction): void {
  legacyIosNativeRegisteredActions.add(action);
}

/** @deprecated Use shouldAttemptLegacyIosNativeTarget + markLegacyIosNativeTargetRegistered */
export function shouldRegisterLegacyIosNativeTarget(action: MediaSessionAction, enabled: boolean): boolean {
  if (!enabled) {
    clearLegacyIosNativeTargetRegistered(action);
    return false;
  }
  if (legacyIosNativeRegisteredActions.has(action)) {
    return false;
  }
  markLegacyIosNativeTargetRegistered(action);
  return true;
}

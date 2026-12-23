import type { MediaSessionAction } from './definitions';

const legacyIosNativeRegisteredActions = new Set<MediaSessionAction>();

export function resetLegacyIosNativeRegistrationForTesting(): void {
  legacyIosNativeRegisteredActions.clear();
}

export function shouldAttemptLegacyIosNativeTarget(action: MediaSessionAction, enabled: boolean): boolean {
  if (!enabled) {
    return false;
  }
  return !legacyIosNativeRegisteredActions.has(action);
}

export function markLegacyIosNativeTargetRegistered(action: MediaSessionAction): void {
  legacyIosNativeRegisteredActions.add(action);
}

/** @deprecated Use shouldAttemptLegacyIosNativeTarget + markLegacyIosNativeTargetRegistered */
export function shouldRegisterLegacyIosNativeTarget(action: MediaSessionAction, enabled: boolean): boolean {
  if (!shouldAttemptLegacyIosNativeTarget(action, enabled)) {
    return false;
  }
  markLegacyIosNativeTargetRegistered(action);
  return true;
}

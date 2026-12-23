import type { MediaSessionAction } from './definitions';

/** Native RETURN_CALLBACK / legacy listener target is installed for this action. */
const legacyIosNativeRegisteredActions = new Set<MediaSessionAction>();
/** Native remote target is currently attached (cleared on legacy disable). */
const legacyIosNativeTargetActive = new Set<MediaSessionAction>();

export function resetLegacyIosNativeRegistrationForTesting(): void {
  legacyIosNativeRegisteredActions.clear();
  legacyIosNativeTargetActive.clear();
}

export function legacyIosNativeTargetIsTracked(action: MediaSessionAction): boolean {
  return legacyIosNativeRegisteredActions.has(action);
}

export function legacyIosNativeTargetIsActive(action: MediaSessionAction): boolean {
  return legacyIosNativeTargetActive.has(action);
}

export function markLegacyIosNativeTargetRegistered(action: MediaSessionAction): void {
  legacyIosNativeRegisteredActions.add(action);
  legacyIosNativeTargetActive.add(action);
}

export function markLegacyIosNativeTargetSuspended(action: MediaSessionAction): void {
  legacyIosNativeTargetActive.delete(action);
}

export function markLegacyIosNativeTargetResumed(action: MediaSessionAction): void {
  if (legacyIosNativeRegisteredActions.has(action)) {
    legacyIosNativeTargetActive.add(action);
  }
}

export function shouldAttemptLegacyIosNativeTarget(action: MediaSessionAction, enabled: boolean): boolean {
  if (!enabled) {
    return false;
  }
  return !legacyIosNativeTargetIsActive(action) && !legacyIosNativeRegisteredActions.has(action);
}

/** @deprecated Use shouldAttemptLegacyIosNativeTarget + mark helpers */
export function shouldRegisterLegacyIosNativeTarget(action: MediaSessionAction, enabled: boolean): boolean {
  if (!enabled) {
    return false;
  }
  if (legacyIosNativeRegisteredActions.has(action)) {
    return false;
  }
  markLegacyIosNativeTargetRegistered(action);
  return true;
}

export function legacyIosNativeNeedsReattachAfterDisable(action: MediaSessionAction, enabled: boolean): boolean {
  return enabled && legacyIosNativeRegisteredActions.has(action) && !legacyIosNativeTargetIsActive(action);
}

import { legacyIosNativeRegisteredActions, legacyIosNativeTargetActive } from './action-handler-state';
import type { MediaSessionAction } from './definitions';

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

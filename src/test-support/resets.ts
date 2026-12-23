import { iosState, legacyIosNativeRegisteredActions, legacyIosNativeTargetActive } from '../action-handler-state';

import { clearAndroidLegacyRegistrationTurn } from './android-legacy-test-api';
import { clearBridgeActionHandlers } from './bridge';

export function clearNativeMediaSessionCapabilityCache(): void {
  iosState.supportsEnabled = undefined;
}

export function resetSharedMediaSessionModuleState(): void {
  clearBridgeActionHandlers();
  legacyIosNativeRegisteredActions.clear();
  legacyIosNativeTargetActive.clear();
  clearNativeMediaSessionCapabilityCache();
  iosState.turn = Promise.resolve();
  clearAndroidLegacyRegistrationTurn();
}

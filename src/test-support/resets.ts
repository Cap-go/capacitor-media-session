import { androidRegistrationTurns, iosState } from '../action-handler-state';

import { clearBridgeActionHandlers } from './bridge';

export function resetSharedMediaSessionModuleState(): void {
  clearBridgeActionHandlers();
  androidRegistrationTurns.clear();
  iosState.turn = Promise.resolve();
}

import { clearBridgeActionHandlers } from '../action-handler-bridge';
import { clearAndroidLegacyRegistrationTurn } from '../android-legacy-action-callbacks';
import { clearLegacyIosNativeRegistrationState } from '../ios-legacy-action-handler';
import { clearIosSetActionHandlerTurn } from '../ios-set-action-handler-turn';
import { clearNativeActionListenerRegistration } from '../native-action-listener';
import { clearNativeMediaSessionCapabilityCache } from '../native-media-session-capabilities';

export function resetSharedMediaSessionModuleState(): void {
  clearBridgeActionHandlers();
  clearLegacyIosNativeRegistrationState();
  clearNativeMediaSessionCapabilityCache();
  clearIosSetActionHandlerTurn();
  clearAndroidLegacyRegistrationTurn();
  clearNativeActionListenerRegistration();
}

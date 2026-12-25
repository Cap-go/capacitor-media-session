import { clearBridgeActionHandlers } from './bridge';

export function resetSharedMediaSessionModuleState(): void {
  clearBridgeActionHandlers();
}

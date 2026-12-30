import { setBridgeActionHandler } from './action-handler-bridge';
import type { ActionHandler, MediaSessionAction } from './definitions';

export async function commitBridgeActionHandlerAfterNative(
  action: MediaSessionAction,
  handler: ActionHandler | null,
  native: () => Promise<void>,
): Promise<void> {
  await native();
  setBridgeActionHandler(action, handler);
}

import { actionHandlers } from '../action-handler-state';
import type { ActionHandler, MediaSessionAction } from '../definitions';

export type ActionDetails = Parameters<ActionHandler>[0];

export function clearBridgeActionHandlers(): void {
  actionHandlers.clear();
}

export function bridgeActionHandlerCount(): number {
  return actionHandlers.size;
}

export function peekBridgeActionHandler(action: MediaSessionAction): ActionHandler | undefined {
  return actionHandlers.get(action);
}

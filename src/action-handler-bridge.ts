import { actionHandlers } from './action-handler-state';
import type { ActionHandler, MediaSessionAction } from './definitions';

export function setBridgeActionHandler(action: MediaSessionAction, handler: ActionHandler | null): void {
  if (handler) {
    actionHandlers.set(action, handler);
    return;
  }
  actionHandlers.delete(action);
}

export function dispatchBridgeActionHandler(event: Parameters<ActionHandler>[0]): void {
  actionHandlers.get(event.action)?.(event);
}

import type { ActionDetails, ActionHandler, MediaSessionAction } from './definitions';

const actionHandlers = new Map<MediaSessionAction, ActionHandler>();

export function setBridgeActionHandler(action: MediaSessionAction, handler: ActionHandler | null): void {
  if (handler) {
    actionHandlers.set(action, handler);
    return;
  }
  actionHandlers.delete(action);
}

export function dispatchBridgeActionHandler(event: ActionDetails): void {
  actionHandlers.get(event.action)?.(event);
}

export function clearBridgeActionHandlers(): void {
  actionHandlers.clear();
}

export function bridgeActionHandlerCount(): number {
  return actionHandlers.size;
}

export function peekBridgeActionHandler(action: MediaSessionAction): ActionHandler | undefined {
  return actionHandlers.get(action);
}

import { actionHandlers } from './action-handler-state';
import type { ActionDetails } from './definitions';

type ListenerHandle = { remove: () => Promise<void> };
type ActionListenerRegistration = {
  addListener(eventName: 'actionHandler', listenerFunc: (event: ActionDetails) => void): Promise<ListenerHandle>;
};

let listeners = new WeakMap<ActionListenerRegistration, Promise<ListenerHandle>>();

function resetNativeActionListeners(): void {
  listeners = new WeakMap();
  actionHandlers.clear();
}

// Capacitor discards the plugin callbacks on removal, so native resets use a window event.
globalThis.addEventListener?.('capgoMediaSessionListenersRemoved', resetNativeActionListeners);

export async function removeNativeActionListeners(
  native: ActionListenerRegistration & { removeAllListeners(): Promise<void> },
): Promise<void> {
  const listener = listeners.get(native);
  resetNativeActionListeners();
  try {
    // Release our saved callback ID before Capacitor clears the listener collection.
    await (await listener)?.remove();
  } finally {
    await native.removeAllListeners();
  }
}

export async function ensureNativeActionListenerWithDispatch(
  native: ActionListenerRegistration,
  dispatch: (event: ActionDetails) => void,
  register: () => Promise<void>,
): Promise<void> {
  const current = listeners;
  let listener = current.get(native);
  if (!listener) {
    listener = native
      .addListener('actionHandler', (event) => {
        if (current === listeners) {
          dispatch(event);
        }
      })
      .catch((error) => {
        current.delete(native);
        throw error;
      });
    current.set(native, listener);
  }
  await listener;
  await register();
}

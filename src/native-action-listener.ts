import type { ActionDetails } from './definitions';

type ListenerHandle = { remove: () => Promise<void> };
type ActionListenerRegistration = {
  addListener(eventName: 'actionHandler', listenerFunc: (event: ActionDetails) => void): Promise<ListenerHandle>;
};

const listeners = new WeakMap<ActionListenerRegistration, Promise<ListenerHandle>>();

export async function ensureNativeActionListenerWithDispatch(
  native: ActionListenerRegistration,
  dispatch: (event: ActionDetails) => void,
  register: () => Promise<void>,
): Promise<void> {
  let listener = listeners.get(native);
  if (!listener) {
    listener = native.addListener('actionHandler', dispatch).catch((error) => {
      listeners.delete(native);
      throw error;
    });
    listeners.set(native, listener);
  }
  await listener;
  await register();
}

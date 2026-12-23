import type { ActionDetails } from './definitions';

type ListenerHandle = { remove: () => Promise<void> };
type ActionListenerRegistration = {
  addListener(eventName: 'actionHandler', listenerFunc: (event: ActionDetails) => void): Promise<ListenerHandle>;
};

const listeners = new WeakMap<ActionListenerRegistration, ListenerHandle['remove']>();

export async function ensureNativeActionListenerWithDispatch(
  native: ActionListenerRegistration,
  dispatch: (event: ActionDetails) => void,
): Promise<void> {
  // Native removeAllListeners bypasses handle.remove(). Refresh the subscription on registration.
  // Keep the previous listener live until its replacement succeeds, including concurrent registrations.
  let active = false;
  const handle = await native.addListener('actionHandler', (event) => {
    if (active) {
      dispatch(event);
    }
  });
  const removePrevious = listeners.get(native);
  active = true;
  listeners.set(native, () => {
    active = false;
    return handle.remove();
  });
  await removePrevious?.();
}

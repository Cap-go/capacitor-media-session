import type { ActionDetails } from './definitions';

type ListenerHandle = { remove: () => Promise<void> };
type ActionListenerRegistration = {
  addListener(eventName: 'actionHandler', listenerFunc: (event: ActionDetails) => void): Promise<ListenerHandle>;
};

export type RegistrationResult = { listenerValid: boolean } | void;

const listeners = new WeakMap<ActionListenerRegistration, Promise<ListenerHandle>>();

export async function ensureNativeActionListenerWithDispatch(
  native: ActionListenerRegistration,
  dispatch: (event: ActionDetails) => void,
  register?: () => Promise<RegistrationResult>,
): Promise<void> {
  // Different Android actions may discover the same reset concurrently.
  function replace(previous?: Promise<ListenerHandle>): Promise<ListenerHandle> {
    const current = listeners.get(native);
    if (current && current !== previous) {
      return current;
    }
    const next = native.addListener('actionHandler', (event) => {
      if (listeners.get(native) === next) {
        dispatch(event);
      }
    });
    listeners.set(native, next);
    return next.then(
      async (handle) => {
        await (await previous)?.remove();
        return handle;
      },
      (error) => {
        if (listeners.get(native) === next) {
          if (previous) {
            listeners.set(native, previous);
          } else {
            listeners.delete(native);
          }
        }
        throw error;
      },
    );
  }

  const current = listeners.get(native);
  if (!register) {
    await replace(current);
    return;
  }
  await (current ?? replace());
  const checked = listeners.get(native);
  let result: RegistrationResult;
  try {
    result = await register();
  } catch (error) {
    // A rejection cannot confirm that the previous listener survived a reset.
    await replace(checked);
    throw error;
  }
  if (result?.listenerValid) {
    return;
  }
  // Old binaries cannot confirm validity. Refresh without repeating their registration.
  await replace(checked);
  if (result?.listenerValid === false && !(await register())?.listenerValid) {
    throw new Error('Action listener reset during registration');
  }
}

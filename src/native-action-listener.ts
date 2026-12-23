import { actionHandlers } from './action-handler-state';
import type { ActionHandler } from './definitions';

type ListenerHandle = { remove: () => Promise<void> };
type ActionListenerRegistration = {
  addListener(eventName: 'actionHandler', listenerFunc: ActionHandler): Promise<ListenerHandle>;
};

type Subscription = {
  native: ActionListenerRegistration;
  generation?: number;
  handle: Promise<ListenerHandle>;
};

let generation = 0;
let current: Subscription | undefined;

async function resetNativeActionListeners(): Promise<void> {
  const listener = current;
  current = undefined;
  actionHandlers.clear();
  await (await listener?.handle)?.remove();
}

// Capacitor copies the window event's JSON fields onto the Event itself.
globalThis.addEventListener?.('capgoMediaSessionListenersRemoved', (event: Event & { generation?: number }) => {
  if (event.generation !== undefined) {
    if (event.generation <= (current?.generation ?? generation)) return;
    generation = event.generation;
  }
  // Native teardown alone does not release the callback ID in the JS bridge.
  void resetNativeActionListeners().catch(() => undefined);
});

export async function removeNativeActionListeners(
  native: ActionListenerRegistration & { removeAllListeners(): Promise<void> },
): Promise<void> {
  try {
    await resetNativeActionListeners();
  } finally {
    await native.removeAllListeners();
  }
}

function subscribe(native: ActionListenerRegistration, dispatch: ActionHandler): Subscription {
  if (current?.native === native) return current;
  const subscription: Subscription = {
    native,
    handle: native
      .addListener('actionHandler', (event) => {
        if (current === subscription) dispatch(event);
      })
      .catch((error) => {
        if (current === subscription) current = undefined;
        throw error;
      }),
  };
  current = subscription;
  return subscription;
}

export async function ensureNativeActionListenerWithDispatch(
  native: ActionListenerRegistration,
  dispatch: ActionHandler,
  register: () => Promise<void | { generation: number; resetGeneration?: number }>,
  requireStampedListener = false,
): Promise<void> {
  // Only a stamped subscription can rely on native reset notifications. Refresh
  // an unverified iOS listener without dropping handlers for other actions.
  if (requireStampedListener && current?.native === native && current.generation === undefined) {
    const previous = current;
    current = undefined;
    await (await previous.handle).remove();
  }
  // A reset can invalidate either phase. Allow one replacement, never commit a stale registration.
  for (let attempt = 0; attempt < 2; attempt++) {
    const listener = subscribe(native, dispatch);
    await listener.handle;
    if (listener !== current) continue;
    const result = await register();
    if (listener === current) {
      // A native reset may have removed the cached listener before its event reaches JS.
      if (result?.resetGeneration !== undefined && result.resetGeneration > result.generation) {
        generation = result.resetGeneration;
        await resetNativeActionListeners();
        continue;
      }
      // The listener's installation generation already includes any earlier, undelivered resets.
      if (result?.generation !== undefined) listener.generation = result.generation;
      return;
    }
  }
  throw new Error('Media session listeners reset during registration');
}

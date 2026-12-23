import { actionHandlers } from './action-handler-state';
import type { ActionHandler, MediaSessionAction } from './definitions';

type ListenerHandle = { remove: () => Promise<void> };
type ActionListenerRegistration = {
  addListener(eventName: 'actionHandler', listenerFunc: ActionHandler): Promise<ListenerHandle>;
};

type Subscription = {
  native: ActionListenerRegistration;
  generation?: number;
  handle: Promise<ListenerHandle>;
  legacy?: Map<MediaSessionAction, Promise<ListenerHandle>>;
};

// A new WebView starts at zero. A stale response supplies the native generation
// for the existing replacement path, even if the reset event never reached JS.
let generation = 0;
let bridge: ActionListenerRegistration | undefined;
let current: Subscription | undefined;

async function resetNativeActionListeners(): Promise<void> {
  const listener = current;
  current = undefined;
  actionHandlers.clear();
  if (listener?.legacy) {
    await Promise.all([...listener.legacy.values()].map(async (handle) => (await handle).remove()));
  } else {
    await (await listener?.handle)?.remove();
  }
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

function listen(native: ActionListenerRegistration, dispatch: ActionHandler) {
  const handle = native.addListener('actionHandler', (event) => {
    const active = current?.legacy ? current.legacy.get(event.action) : current?.handle;
    if (active === handle) dispatch(event);
  });
  return handle;
}

function subscribe(native: ActionListenerRegistration, dispatch: ActionHandler): Subscription {
  if (current?.native === native) return current;
  if (bridge !== native) {
    bridge = native;
    generation = 0;
  }
  const subscription: Subscription = {
    native,
    handle: listen(native, dispatch),
  };
  subscription.handle.catch(() => {
    if (current === subscription) current = undefined;
  });
  current = subscription;
  return subscription;
}

export async function ensureNativeActionListenerWithDispatch(
  native: ActionListenerRegistration,
  dispatch: ActionHandler,
  register: (expectedGeneration: number) => Promise<void | { generation: number; resetGeneration?: number }>,
  requireStampedListener = false,
  options?: { action: MediaSessionAction; enabled: boolean },
): Promise<void> {
  // A reset can invalidate either phase. Allow one replacement, never commit a stale registration.
  for (let attempt = 0; attempt < 2; attempt++) {
    const listener = subscribe(native, dispatch);
    await listener.handle;
    if (listener !== current) continue;
    const result = await register(listener.generation ?? generation);
    if (listener === current) {
      // A native reset may have removed the cached listener before its event reaches JS.
      if (result?.resetGeneration !== undefined && result.resetGeneration > result.generation) {
        generation = result.resetGeneration;
        await resetNativeActionListeners();
        continue;
      }
      // The listener's installation generation already includes any earlier, undelivered resets.
      if (result?.generation !== undefined) listener.generation = result.generation;
      else if (requireStampedListener && options) {
        const { action, enabled } = options;
        // Old iOS silently clears listeners. Rebind only the requested action after native
        // settles, keeping callback IDs for pending events on other actions intact.
        const first = !listener.legacy;
        listener.legacy ??= new Map([[action, listener.handle]]);
        const previous = listener.legacy.get(action);
        if (!enabled) {
          listener.legacy.delete(action);
          await (await previous)?.remove();
        } else if (!first) {
          const next = listen(native, dispatch);
          const handle = await next;
          if (listener !== current) {
            await handle.remove();
            continue;
          }
          listener.legacy.set(action, next);
          await (await previous)?.remove();
        }
      }
      return;
    }
  }
  throw new Error('Media session listeners reset during registration');
}

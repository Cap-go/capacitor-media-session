import { Capacitor } from '@capacitor/core';

import { actionHandlers } from './action-handler-state';
import type { ActionHandler, MediaSessionAction } from './definitions';

type ListenerHandle = { remove: () => Promise<void> };
type ActionListenerRegistration = {
  addListener(eventName: string, listenerFunc: ActionHandler): Promise<ListenerHandle>;
};

type LegacyListener = {
  latest: Promise<ListenerHandle>;
  previous?: Promise<ListenerHandle>;
  delivered?: boolean;
};

type Subscription = {
  native: ActionListenerRegistration;
  handle: Promise<ListenerHandle>;
  legacy?: Map<MediaSessionAction, LegacyListener>;
};

// A new WebView starts at zero. A stale response supplies the native generation
// for the existing replacement path, even if the reset event never reached JS.
let generation = 0;
let bridge: ActionListenerRegistration | undefined;
let current: Subscription | undefined;

async function releaseLegacy(listener?: LegacyListener) {
  await (await listener?.latest)?.remove();
  await (await listener?.previous)?.remove();
}

async function resetNativeActionListeners(): Promise<void> {
  const listener = current;
  current = undefined;
  actionHandlers.clear();
  if (listener?.legacy) {
    await Promise.all([...listener.legacy.values()].map(releaseLegacy));
  } else {
    await (await listener?.handle)?.remove();
  }
}

// Capacitor copies the window event's JSON fields onto the Event itself.
globalThis.addEventListener?.('capgoMediaSessionListenersRemoved', (event: Event & { generation?: number }) => {
  if (event.generation !== undefined) {
    if (event.generation <= generation) return;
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
  // Android delivers handler calls on their own event, so an app's actionHandler listener is
  // not called as well. Older Android never emits either event. iOS binaries only emit actionHandler.
  const eventName = Capacitor.getPlatform() === 'android' ? 'capgoActionHandler' : 'actionHandler';
  const handle = native.addListener(eventName, (event) => {
    if (!current?.legacy) {
      if (current?.handle === handle) dispatch(event);
      return;
    }
    const active = current.legacy.get(event.action);
    if (active?.previous === handle) {
      active.delivered = true;
      dispatch(event);
    } else if (active?.latest === handle) {
      // Capacitor iOS visits listeners in installation order. The first message on
      // the new ID proves it is live. Its older sibling may already have delivered it.
      if (active.previous) {
        void active.previous.then((old) => old.remove()).catch(() => undefined);
        active.previous = undefined;
        if (active.delivered) return;
      }
      dispatch(event);
    }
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
    const result = await register(generation);
    // A held signal may have retired this listener while native was reporting a
    // newer reset. Use the newest stamp for the replacement even in that case.
    if (result?.resetGeneration !== undefined && result.resetGeneration > result.generation) {
      generation = Math.max(generation, result.resetGeneration);
      if (listener === current) await resetNativeActionListeners();
      continue;
    }
    if (listener === current) {
      // The listener's installation generation already includes any earlier, undelivered resets.
      if (result?.generation !== undefined) generation = result.generation;
      else if (requireStampedListener && options) {
        const { action, enabled } = options;
        // Old iOS silently clears listeners. Rebind only the requested action after native
        // settles, keeping callback IDs for pending events on other actions intact.
        const first = !listener.legacy;
        listener.legacy ??= new Map([[action, { latest: listener.handle }]]);
        const previous = listener.legacy.get(action);
        if (!enabled) {
          listener.legacy.delete(action);
          await releaseLegacy(previous);
        } else if (!first) {
          const next = listen(native, dispatch);
          const handle = await next;
          if (listener !== current) {
            await handle.remove();
            continue;
          }
          // A JS handle only acknowledges posting addListener. Keep one predecessor
          // for in-flight events, even when replacements outpace native delivery.
          listener.legacy.set(action, { latest: next, previous: previous?.latest });
          await (await previous?.previous)?.remove();
        }
      }
      return;
    }
  }
  throw new Error('Media session listeners reset during registration');
}

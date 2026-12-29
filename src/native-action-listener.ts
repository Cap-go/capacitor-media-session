import { Capacitor } from '@capacitor/core';

import { actionHandlers } from './action-handler-state';
import type { ActionHandler, MediaSessionAction } from './definitions';

type ListenerHandle = { remove: () => Promise<void> };
type ActionListenerRegistration = {
  addListener(eventName: string, listenerFunc: ActionHandler): Promise<ListenerHandle>;
};

// Oldest first, the order in which native installed them.
type LegacyListener = {
  handles: Promise<ListenerHandle>[];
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

async function release(handles: Promise<ListenerHandle>[] = []) {
  await Promise.all(handles.map(async (handle) => (await handle).remove()));
}

async function resetNativeActionListeners(): Promise<void> {
  const listener = current;
  current = undefined;
  actionHandlers.clear();
  if (listener?.legacy) {
    await Promise.all([...listener.legacy.values()].map(({ handles }) => release(handles)));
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
    const index = active?.handles.indexOf(handle) ?? -1;
    if (!active || index < 0) return;
    // Capacitor iOS visits listeners in installation order. A message on a newer ID proves
    // it is live, and an older ID may already have delivered the same press.
    const repeated = index > 0 && active.delivered;
    void release(active.handles.splice(0, index)).catch(() => undefined);
    active.delivered = true;
    if (!repeated) dispatch(event);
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

async function addLegacyListener(subscription: Subscription, action: MediaSessionAction, dispatch: ActionHandler) {
  const next = listen(subscription.native, dispatch);
  const handle = await next;
  if (subscription !== current || !subscription.legacy) {
    await handle.remove();
    return;
  }
  const active = subscription.legacy.get(action);
  if (active) active.handles.push(next);
  else subscription.legacy.set(action, { handles: [next] });
}

export async function ensureNativeActionListenerWithDispatch(
  native: ActionListenerRegistration,
  dispatch: ActionHandler,
  register: (expectedGeneration: number) => Promise<void | { generation: number; resetGeneration?: number }>,
  requireStampedListener = false,
  options?: { action: MediaSessionAction; enabled: boolean },
): Promise<void> {
  // A reset can invalidate either phase. Allow one replacement, never commit a stale registration.
  // A newer generation means that native really was reset again, so that attempt does not count.
  let known: number;
  for (let attempt = 0; attempt < 2; attempt += generation > known ? 0 : 1) {
    const listener = subscribe(native, dispatch);
    known = generation;
    await listener.handle;
    if (listener !== current) continue;
    // Native handles calls in order. Adding the listener first means the answer to register proves
    // it is installed, which is needed before an ID is dropped or a new action gets its first press.
    const early = options?.enabled && listener.legacy && listener.legacy.get(options.action)?.handles.length !== 1;
    if (early) await addLegacyListener(listener, options.action, dispatch);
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
        // Old iOS silently clears listeners. Rebind only the requested action, keeping
        // callback IDs for pending events on other actions intact.
        const first = !listener.legacy;
        listener.legacy ??= new Map([[action, { handles: [listener.handle] }]]);
        const active = listener.legacy.get(action);
        if (!enabled) {
          listener.legacy.delete(action);
          await release(active?.handles);
        } else if (active) {
          active.delivered = false;
          // The oldest ID stays until a newer one delivers, however many replacements finish
          // first. Main's listener keeps its ID in the same way. The IDs in between are not needed:
          // native had the oldest one installed all along, or lost it in a reset, and by now has
          // sent everything addressed before the newest was installed.
          await release(active.handles.splice(1, active.handles.length - 2));
          if (!first && !early) {
            await addLegacyListener(listener, action, dispatch);
            if (listener !== current) continue;
          }
        }
      }
      return;
    }
  }
  throw new Error('Media session listeners reset during registration');
}

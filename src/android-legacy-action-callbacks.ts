import { Capacitor } from '@capacitor/core';

import type { ActionHandler, ActionHandlerOptions, MediaSessionAction } from './definitions';

type Registration = string | { remove(): void | Promise<void> } | void;
type Options = ActionHandlerOptions & { enabled: boolean };
export type LegacyRegister = (options: Options, callback: ActionHandler | null) => Promise<Registration>;
type Bridge = {
  removeListener?(plugin: string, id: string, event: string, callback: () => void): void;
  nativeCallback?(plugin: string, method: string, options: object): void;
};

function release(registration: Registration) {
  if (typeof registration !== 'string') return registration?.remove();
  if (!registration || registration === '-1') return;
  const bridge = ((globalThis as { Capacitor?: Bridge }).Capacitor ?? Capacitor) as Bridge;
  if (bridge.removeListener) {
    bridge.removeListener('MediaSession', registration, 'setActionHandler', () => undefined);
  } else {
    bridge.nativeCallback?.('MediaSession', 'removeListener', {
      callbackId: registration,
      eventName: 'setActionHandler',
    });
  }
}

export function legacyAndroidActions(register: LegacyRegister): {
  set(options: Options, handler: ActionHandler | null): Promise<void>;
  reset(): Promise<void>;
} {
  const active = new Map<MediaSessionAction, { callback: ActionHandler; registration: Registration }>();

  async function set(options: Options, handler: ActionHandler | null) {
    const { action } = options;
    const previous = active.get(action);
    const callback: ActionHandler = (event) => {
      if (active.get(action)?.callback === callback) handler?.(event);
    };
    const registration = await register(options, handler && callback);
    if (handler) active.set(action, { callback, registration });
    else active.delete(action);
    await release(previous?.registration);
  }

  async function reset() {
    // The old plugin keeps a separate action map. Only a dangling callback disables an entry.
    const pending = Array.from(active, async ([action, { registration }]) => {
      try {
        await register({ action, enabled: false }, null);
      } finally {
        await release(registration);
      }
    });
    active.clear();
    await Promise.all(pending);
  }

  return { set, reset };
}

import { Capacitor } from '@capacitor/core';

import type { ActionHandler, ActionHandlerOptions, MediaSessionAction } from './definitions';

type Registration = string | { remove(): void | Promise<void> } | void;
type Options = ActionHandlerOptions & { enabled: boolean };
export type LegacyRegister = (options: Options, callback: ActionHandler | null) => Promise<Registration>;
type Bridge = {
  removeListener?(plugin: string, id: string, event: string, callback: () => void): void;
  nativeCallback?(plugin: string, method: string, options: object): void;
};

type Entry = { registration?: Registration; previous?: Entry };

async function release(entry?: Entry) {
  const registration = entry?.registration;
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
  const active = new Map<MediaSessionAction, Entry>();

  async function set(options: Options, handler: ActionHandler | null) {
    const { action } = options;
    const previous = active.get(action);
    const entry: Entry = { previous };
    const callback: ActionHandler = (event) => {
      const latest = active.get(action);
      if (latest === entry) {
        // The first message on this ID proves native has switched to it.
        void release(entry.previous).catch(() => undefined);
        entry.previous = undefined;
      } else if (latest?.previous !== entry) return;
      handler?.(event);
    };
    entry.registration = await register(options, handler && callback);
    if (!handler) {
      active.delete(action);
      await Promise.all([release(previous), release(previous?.previous)]);
      return;
    }
    // A returned ID only acknowledges posting the call. Native keeps tapping the
    // previous ID until it handles that call, so keep one predecessor for the handoff.
    active.set(action, entry);
    const older = previous?.previous;
    if (previous) previous.previous = undefined;
    await release(older);
  }

  async function reset() {
    // The old plugin keeps a separate action map. Only a dangling callback disables an entry.
    const pending = Array.from(active, async ([action, entry]) => {
      try {
        await register({ action, enabled: false }, null);
      } finally {
        await Promise.all([release(entry), release(entry.previous)]);
      }
    });
    active.clear();
    await Promise.all(pending);
  }

  return { set, reset };
}

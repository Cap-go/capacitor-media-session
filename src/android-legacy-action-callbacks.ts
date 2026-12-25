import { Capacitor } from '@capacitor/core';

import type { ActionHandler, ActionHandlerOptions, MediaSessionAction } from './definitions';

type Registration = string | { remove(): void | Promise<void> } | void;
type Options = ActionHandlerOptions & { enabled: boolean };
export type LegacyRegister = (options: Options, callback: ActionHandler | null) => Promise<Registration>;
type Bridge = {
  removeListener?(plugin: string, id: string, event: string, callback: () => void): void;
  nativeCallback?(plugin: string, method: string, options: object): void;
};

type Entry = { registration?: Registration; previous?: Entry; retired?: boolean };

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

// Releases an entry and everything it replaced, each at most once.
async function retire(entry?: Entry) {
  const releases: Promise<unknown>[] = [];
  while (entry && !entry.retired) {
    const { previous } = entry;
    entry.retired = true;
    entry.previous = undefined;
    releases.push(release(entry));
    entry = previous;
  }
  await Promise.all(releases);
}

export function legacyAndroidActions(
  register: LegacyRegister,
  confirm: () => Promise<unknown>,
): {
  set(options: Options, handler: ActionHandler | null): Promise<void>;
  reset(): Promise<void>;
} {
  const active = new Map<MediaSessionAction, Entry>();

  // A returned ID only acknowledges posting the call. Native keeps tapping an earlier ID until
  // it handles that call, so replaced entries stay live until native is known to be past them.
  async function retireAfterSwitch(entry: Entry) {
    try {
      // Native answers plugin calls in posting order, so this reply follows the switch to entry.
      await confirm();
      // Keep one predecessor for a tap that raced the switch. The first message on entry retires it.
      await retire(entry.previous?.previous);
    } catch {
      // Without a confirmation the first message on a newer ID still retires the older ones.
    }
  }

  async function set(options: Options, handler: ActionHandler | null) {
    const { action } = options;
    const entry: Entry = { previous: active.get(action) };
    const callback: ActionHandler = (event) => {
      if (entry.retired) return;
      // A message on this ID proves native has switched to it.
      void retire(entry.previous).catch(() => undefined);
      handler?.(event);
    };
    entry.registration = await register(options, handler && callback);
    if (!handler) {
      active.delete(action);
      await retire(entry.previous);
      return;
    }
    active.set(action, entry);
    if (entry.previous?.previous && !entry.previous.previous.retired) void retireAfterSwitch(entry);
  }

  async function reset() {
    // The old plugin keeps a separate action map. Only a dangling callback disables an entry.
    const pending = Array.from(active, async ([action, entry]) => {
      try {
        await register({ action, enabled: false }, null);
      } finally {
        await retire(entry);
      }
    });
    active.clear();
    await Promise.all(pending);
  }

  return { set, reset };
}

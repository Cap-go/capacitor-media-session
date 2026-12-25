import { Capacitor } from '@capacitor/core';

import type { ActionHandler, ActionHandlerOptions, MediaSessionAction } from './definitions';

type Registration = string | { remove(): void | Promise<void> } | void;
type Options = ActionHandlerOptions & { enabled: boolean };
export type LegacyRegister = (options: Options, callback: ActionHandler | null) => Promise<Registration>;
type Bridge = {
  removeListener?(plugin: string, id: string, event: string, callback: () => void): void;
  nativeCallback?(plugin: string, method: string, options: object): void;
};

// live: native is known to have switched to this entry.
type Entry = { registration?: Registration; previous?: Entry; retired?: boolean; live?: boolean };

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

function retireOlder(entry?: Entry) {
  const older = entry?.previous;
  if (entry) entry.previous = undefined;
  return retire(older);
}

export function legacyAndroidActions(
  register: LegacyRegister,
  confirm: () => Promise<unknown>,
): {
  set(options: Options, handler: ActionHandler | null): Promise<void>;
  reset(removeListeners?: () => Promise<void>): Promise<void>;
} {
  const active = new Map<MediaSessionAction, Entry>();

  // A returned ID only acknowledges posting the call. Native keeps tapping an earlier ID until
  // it handles that call, so replaced entries stay live until native is known to be past them.
  async function retireAfterSwitch(entry: Entry) {
    // JS messages and taps both pass through Android's main thread. Once JS knows that native uses
    // base, everything JS posts from then on follows the last tap on anything older.
    let base = entry.previous;
    while (base?.previous && !base.live) base = base.previous;
    try {
      // Native answers plugin calls in posting order, so this reply follows the switch to entry.
      await confirm();
      if (entry.retired) return;
      entry.live = true;
      await retireOlder(base);
      // Keep only what native used before these replacements. A tap may still be on its way from there.
      // The first message on entry retires it. Native only passed through the entries in between.
      const replaced: Entry[] = [];
      for (let older = entry.previous; older; older = older.previous) replaced.push(older);
      entry.previous = replaced.pop();
      for (const older of replaced) older.previous = undefined;
      await Promise.all(replaced.map(retire));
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
      void retireOlder(entry).catch(() => undefined);
      handler?.(event);
    };
    entry.registration = await register(options, handler && callback);
    if (!handler) {
      active.delete(action);
      await retire(entry.previous);
      return;
    }
    active.set(action, entry);
    if (entry.previous) void retireAfterSwitch(entry);
  }

  async function reset(removeListeners = async () => undefined as void) {
    const entries = Array.from(active);
    active.clear();
    try {
      // The released wrapper only did this, and its handlers kept receiving taps meanwhile.
      await removeListeners();
    } finally {
      try {
        // The old plugin keeps a separate action map. Only a dangling callback disables an entry.
        await Promise.all(entries.map(([action]) => register({ action, enabled: false }, null)));
        if (entries.length) {
          // The first answer proves that native has disabled the actions. The second follows any tap
          // that was still being sent, because this call has to pass through the main thread as well.
          await removeListeners();
          await removeListeners();
        }
      } finally {
        await Promise.all(entries.map(([, entry]) => retire(entry)));
      }
    }
  }

  return { set, reset };
}

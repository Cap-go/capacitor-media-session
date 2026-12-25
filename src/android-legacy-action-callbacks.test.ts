import { expect, mock, test } from 'bun:test';

import { runListenerTurn } from './action-handler-state';
import { legacyAndroidActions } from './android-legacy-action-callbacks';
import type { ActionHandler } from './definitions';

const play = { action: 'play', enabled: true } as const;
const confirm = async () => undefined;

test('tracks and releases callback IDs through Capacitor.removeListener without fromNative', async () => {
  const scope = globalThis as { Capacitor?: unknown };
  const previous = scope.Capacitor;
  const fromNative = mock(() => undefined);
  const stored = new Set<string>();
  const removeListener = mock((plugin: string, id: string, event: string) => {
    expect(plugin).toBe('MediaSession');
    expect(event).toBe('setActionHandler');
    expect(stored.delete(id)).toBe(true);
  });
  try {
    scope.Capacitor = { fromNative, removeListener };
    for (const id of ['callback-7', 'callback-cap-9', 'cb-1']) {
      const actions = legacyAndroidActions(async (_options, callback) => {
        if (!callback) return '-1';
        stored.add(id);
        return id;
      }, confirm);
      await actions.set(play, () => undefined);
      expect(stored.size).toBe(1);
      await actions.set({ ...play, enabled: false }, null);
      expect(stored.size).toBe(0);
      expect(fromNative).not.toHaveBeenCalled();
      expect(removeListener).toHaveBeenCalledTimes(1);
      expect(removeListener.mock.calls[0].slice(0, 3)).toEqual(['MediaSession', id, 'setActionHandler']);
      removeListener.mockClear();
    }
  } finally {
    scope.Capacitor = previous;
  }
});

test('release invokes handle.remove once and retires the saved callback', async () => {
  const handles = new Set<ActionHandler>();
  const remove = mock(() => handles.clear());
  const actions = legacyAndroidActions(async (_options, callback) => {
    if (!callback) return;
    handles.add(callback);
    return { remove };
  }, confirm);
  const handler = mock(() => undefined);
  await actions.set(play, handler);
  expect(handles.size).toBe(1);
  const [saved] = handles;
  await actions.reset();
  await actions.reset();
  expect(handles.size).toBe(0);
  expect(remove).toHaveBeenCalledTimes(1);
  saved(play);
  expect(handler).not.toHaveBeenCalled();
});

test('legacy registration and callback release serialize per action', async () => {
  const order: number[] = [];
  let releaseFirst!: () => void;
  const blocked = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let latest!: ActionHandler;
  const actions = legacyAndroidActions(async (_options, callback) => {
    if (!order.length) await blocked;
    latest = callback!;
    order.push(order.length + 1);
    return {
      remove() {
        order.push(3);
      },
    };
  }, confirm);
  const set = () => runListenerTurn(() => actions.set(play, () => undefined));
  const pending = [set(), set()];
  expect(order).toEqual([]);
  releaseFirst();
  await Promise.all(pending);
  expect(order).toEqual([1, 2]);
  latest(play);
  expect(order).toEqual([1, 2, 3]);
});

test('without a confirmation, earlier callbacks stay live until a newer one delivers', async () => {
  const released: number[] = [];
  const callbacks: ActionHandler[] = [];
  const delivered: number[] = [];
  const actions = legacyAndroidActions(
    async (_options, callback) => {
      if (!callback) return;
      const index = callbacks.push(callback) - 1;
      return { remove: () => void released.push(index) };
    },
    () => Promise.reject(new Error('not implemented')),
  );
  for (let i = 0; i < 4; i++) await actions.set(play, () => delivered.push(i));
  callbacks[0](play);
  expect(released).toEqual([]);
  callbacks[2](play);
  expect(released.sort()).toEqual([0, 1]);
  callbacks[0](play);
  callbacks[3](play);
  expect(delivered).toEqual([0, 2, 3]);
  await actions.reset();
  expect(released.sort()).toEqual([0, 1, 2, 3]);
});

test('a callback that already delivered survives the next replacement for a press on its way', async () => {
  const saved: ActionHandler[] = [];
  let answers = 0;
  const actions = legacyAndroidActions(
    async (_options, callback) => {
      if (callback) saved.push(callback);
      return { remove: () => undefined };
    },
    // Native never answers the first question.
    () => (answers++ ? Promise.resolve() : new Promise(() => undefined)),
  );
  const pressed: string[] = [];
  for (const name of ['A', 'B']) await actions.set(play, () => pressed.push(name));
  saved[1](play);
  await actions.set(play, () => pressed.push('C'));
  await new Promise((resolve) => setImmediate(resolve));
  saved[1](play);
  saved[0](play);
  saved[2](play);
  expect(pressed).toEqual(['B', 'B', 'C']);
});

import { expect, mock, test } from 'bun:test';

import { runListenerTurn } from './action-handler-state';
import { legacyAndroidActions } from './android-legacy-action-callbacks';
import type { ActionHandler } from './definitions';

const play = { action: 'play', enabled: true } as const;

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
      });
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
  });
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
  });
  const set = () => runListenerTurn(() => actions.set(play, () => undefined));
  const pending = [set(), set()];
  expect(order).toEqual([]);
  releaseFirst();
  await Promise.all(pending);
  expect(order).toEqual([1, 2]);
  latest(play);
  expect(order).toEqual([1, 2, 3]);
});

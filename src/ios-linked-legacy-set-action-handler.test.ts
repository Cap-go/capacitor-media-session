import { Capacitor } from '@capacitor/core';
import { expect, mock, test } from 'bun:test';

import type { ActionHandler, ActionHandlerOptions } from './definitions';
import { peekBridgeActionHandler } from './test-support/bridge';
import { resetSharedMediaSessionModuleState } from './test-support/resets';

test('linked legacy iOS forwards every call through replace, disable, resume and listener reset', async () => {
  resetSharedMediaSessionModuleState();
  const { getPlatform } = Capacitor;
  const listeners = new Set<ActionHandler>();
  const targets: (() => void)[] = [];
  const tap = () => targets.forEach((fire) => fire());
  const nativeCalls: (ActionHandler | null)[] = [];
  const native = {
    async addListener(_name: string, handler: ActionHandler) {
      listeners.add(handler);
      return {
        async remove() {
          listeners.delete(handler);
        },
      };
    },
    async removeAllListeners() {
      listeners.clear();
    },
    // origin/main reads only action, adds a target every time and resolves with no payload.
    async setActionHandler(options: ActionHandlerOptions, handler: ActionHandler | null) {
      const { action } = options;
      expect(options).toEqual({ action: 'play', enabled: handler !== null, expectedGeneration: 0 });
      nativeCalls.push(handler);
      targets.push(() => listeners.forEach((listener) => listener({ action })));
    },
  };
  try {
    Capacitor.getPlatform = () => 'ios';
    mock.module('@capacitor/core', () => ({ Capacitor, registerPlugin: () => native }));
    const { MediaSession } = await import(`./index?linked-${crypto.randomUUID()}`);
    const play = { action: 'play' } as const;
    const first = mock(() => undefined);
    const second = mock(() => undefined);
    await MediaSession.setActionHandler(play, null);
    expect(targets).toHaveLength(1);
    expect(listeners.size).toBe(0);
    await MediaSession.setActionHandler(play, first);
    await MediaSession.setActionHandler(play, second);
    expect(listeners.size).toBe(2);
    expect(nativeCalls).toEqual([null, first, second]);
    expect(peekBridgeActionHandler('play')).toBe(second);
    tap();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(3);
    await MediaSession.setActionHandler(play, null);
    expect(listeners.size).toBe(0);
    expect(peekBridgeActionHandler('play')).toBeUndefined();
    tap();
    expect(second).toHaveBeenCalledTimes(3);
    await MediaSession.setActionHandler(play, second);
    expect(nativeCalls).toEqual([null, first, second, null, second]);
    expect(peekBridgeActionHandler('play')).toBe(second);
    tap();
    expect(second).toHaveBeenCalledTimes(8);
    await MediaSession.setActionHandler(play, null);
    await MediaSession.removeAllListeners();
    tap();
    expect(second).toHaveBeenCalledTimes(8);
    await MediaSession.setActionHandler(play, first);
    tap();
    expect(first).toHaveBeenCalledTimes(7);
    expect(second).toHaveBeenCalledTimes(8);
    expect(listeners.size).toBe(1);
    expect(targets).toHaveLength(7);
  } finally {
    Capacitor.getPlatform = getPlatform;
    resetSharedMediaSessionModuleState();
    mock.restore();
  }
});

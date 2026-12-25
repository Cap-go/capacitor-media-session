import { Capacitor } from '@capacitor/core';
import { expect, mock, test } from 'bun:test';

import type { ActionDetails } from './test-support/bridge';
import { peekBridgeActionHandler } from './test-support/bridge';
import { resetSharedMediaSessionModuleState } from './test-support/resets';

test('Android disable then enable after reset finishes enabled with one delivery', async () => {
  const { getPlatform } = Capacitor;
  const handlers = new Set<(event: ActionDetails) => void>();
  const calls: boolean[] = [];
  let enabled = false;
  const native = {
    async addListener(_name: string, handler: (event: ActionDetails) => void) {
      handlers.add(handler);
      return {
        async remove() {
          handlers.delete(handler);
        },
      };
    },
    async removeAllListeners() {
      handlers.clear();
      enabled = false;
    },
    async setActionHandlerListener(options: { enabled: boolean }) {
      calls.push(options.enabled);
      enabled = options.enabled;
    },
  };
  try {
    Capacitor.getPlatform = () => 'android';
    mock.module('@capacitor/core', () => ({ Capacitor, registerPlugin: () => native }));
    const { MediaSession } = await import(`./index?android-listener-${crypto.randomUUID()}`);
    const play = mock(() => undefined);
    await MediaSession.setActionHandler({ action: 'play' }, play);
    expect(enabled).toBe(true);
    await MediaSession.removeAllListeners();
    expect(enabled).toBe(false);
    expect(handlers.size).toBe(0);
    await Promise.all([
      MediaSession.setActionHandler({ action: 'play' }, null),
      MediaSession.setActionHandler({ action: 'play' }, play),
    ]);
    expect(calls).toEqual([true, false, true]);
    expect(enabled).toBe(true);
    expect(handlers.size).toBe(1);
    handlers.forEach((handler) => handler({ action: 'play' }));
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith({ action: 'play' });
  } finally {
    Capacitor.getPlatform = getPlatform;
    resetSharedMediaSessionModuleState();
    mock.restore();
  }
});

for (const mode of ['listener', 'legacy code', 'legacy message']) {
  test(`Android ${mode} enables, replaces and disables the original action`, async () => {
    const { getPlatform } = Capacitor;
    let deliver!: (event: ActionDetails) => void;
    const native = {
      async addListener(_name: string, handler: typeof deliver) {
        deliver = handler;
        return { remove: async () => undefined };
      },
      setActionHandlerListener: mock(async () => {
        if (mode === 'legacy code') throw Object.assign(new Error(), { code: 'UNIMPLEMENTED' });
        if (mode === 'legacy message')
          throw new Error('"MediaSession.setActionHandlerListener()" is not implemented on android');
      }),
      setActionHandler: mock(async (_options: object, handler: typeof deliver | null) => {
        deliver = handler ?? (() => undefined);
      }),
    };
    try {
      Capacitor.getPlatform = () => 'android';
      mock.module('@capacitor/core', () => ({ Capacitor, registerPlugin: () => native }));
      const { MediaSession } = await import(`./index?android-compat-${crypto.randomUUID()}`);
      const first = mock(() => undefined);
      const second = mock(() => undefined);
      const options: ActionDetails = { action: 'play' };
      const pending = MediaSession.setActionHandler(options, first);
      options.action = 'pause';
      await pending;
      const firstCallback = deliver;
      expect(peekBridgeActionHandler('play')).toBe(first);
      deliver({ action: 'play' });
      expect(first).toHaveBeenCalledTimes(1);
      await MediaSession.setActionHandler({ action: 'play' }, second);
      const secondCallback = deliver;
      expect(peekBridgeActionHandler('play')).toBe(second);
      deliver({ action: 'play' });
      await MediaSession.setActionHandler({ action: 'play' }, null);
      deliver({ action: 'play' });
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(1);
      const calls = [first, second, null].map((handler) => [{ action: 'play', enabled: !!handler }, handler]);
      expect(native.setActionHandlerListener.mock.calls).toEqual(
        calls.map(([options]) => [{ ...options, expectedGeneration: 0 }]),
      );
      // The exact app handlers are committed above. The native callbacks must now be distinct gates.
      const directCalls = calls.map(([options], i) => [options, [firstCallback, secondCallback, null][i]]);
      expect(native.setActionHandler.mock.calls).toEqual(mode === 'listener' ? [] : directCalls);
      if (mode !== 'listener') {
        expect(firstCallback).not.toBe(secondCallback);
        firstCallback({ action: 'play' });
        secondCallback({ action: 'play' });
        expect(first).toHaveBeenCalledTimes(1);
        expect(second).toHaveBeenCalledTimes(1);
      }
      const failure = new Error('registration failed');
      native.setActionHandlerListener.mockRejectedValueOnce(failure);
      await expect(MediaSession.setActionHandler({ action: 'play' }, first)).rejects.toBe(failure);
    } finally {
      Capacitor.getPlatform = getPlatform;
      resetSharedMediaSessionModuleState();
      mock.restore();
    }
  });
}

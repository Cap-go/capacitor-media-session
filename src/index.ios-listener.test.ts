import { Capacitor } from '@capacitor/core';
import { expect, mock, test } from 'bun:test';

import type { ActionDetails } from './test-support/bridge';
import { peekBridgeActionHandler } from './test-support/bridge';
import { resetSharedMediaSessionModuleState } from './test-support/resets';

test('replace then disable then re-enable uses production index routing', async () => {
  const { getPlatform } = Capacitor;
  const nativeCalls: object[] = [];
  let deliver!: (event: ActionDetails) => void;
  const native = {
    addListener: mock(async (name: string, listener: typeof deliver) => {
      expect(name).toBe('actionHandler');
      deliver = listener;
      return { remove: async () => undefined };
    }),
    async setActionHandler(options: object) {
      nativeCalls.push(options);
      return { generation: 7 };
    },
  };
  try {
    Capacitor.getPlatform = () => 'ios';
    mock.module('@capacitor/core', () => ({ Capacitor, registerPlugin: () => native }));
    const { MediaSession } = await import(`./index?ios-listener-${crypto.randomUUID()}`);
    const handlerA = mock(() => undefined);
    const handlerB = mock(() => undefined);
    await MediaSession.setActionHandler({ action: 'play' }, handlerA);
    await MediaSession.setActionHandler({ action: 'play' }, handlerB);
    deliver({ action: 'play' });
    expect(handlerB).toHaveBeenCalledTimes(1);
    await MediaSession.setActionHandler({ action: 'play' }, null);
    expect(peekBridgeActionHandler('play')).toBeUndefined();
    deliver({ action: 'play' });
    expect(handlerB).toHaveBeenCalledTimes(1);
    await MediaSession.setActionHandler({ action: 'play' }, handlerB);
    expect(peekBridgeActionHandler('play')).toBe(handlerB);
    deliver({ action: 'play' });
    expect(handlerB).toHaveBeenCalledTimes(2);
    expect(handlerA).not.toHaveBeenCalled();
    expect(native.addListener).toHaveBeenCalledTimes(1);
    expect(nativeCalls).toEqual([
      { action: 'play', enabled: true, expectedGeneration: 0 },
      ...[true, false, true].map((enabled) => ({ action: 'play', enabled, expectedGeneration: 7 })),
    ]);
  } finally {
    Capacitor.getPlatform = getPlatform;
    resetSharedMediaSessionModuleState();
    mock.restore();
  }
});

test('removeAllListeners then setActionHandler delivers once on the same iOS bridge', async () => {
  const { getPlatform } = Capacitor;
  const listeners: ((event: ActionDetails) => void)[] = [];
  const release = mock(async () => undefined);
  const native = {
    addListener: mock(async (name: string, handler: (event: ActionDetails) => void) => {
      expect(name).toBe('actionHandler');
      listeners.push(handler);
      return { remove: release };
    }),
    removeAllListeners: mock(async () => {
      listeners.length = 0;
    }),
    setActionHandler: mock(async () => ({ generation: 0 })),
  };
  try {
    Capacitor.getPlatform = () => 'ios';
    mock.module('@capacitor/core', () => ({ Capacitor, registerPlugin: () => native }));
    const { MediaSession } = await import(`./index?ios-reset-${crypto.randomUUID()}`);
    const oldPlay = mock(() => undefined);
    const play = mock(() => undefined);
    await MediaSession.setActionHandler({ action: 'play' }, oldPlay);
    const [oldListener] = listeners;
    await MediaSession.removeAllListeners();
    expect(release).toHaveBeenCalledTimes(1);
    expect(native.removeAllListeners).toHaveBeenCalledTimes(1);
    expect(listeners).toHaveLength(0);
    expect(peekBridgeActionHandler('play')).toBeUndefined();
    await MediaSession.setActionHandler({ action: 'play' }, play);
    expect(native.addListener).toHaveBeenCalledTimes(2);
    expect(listeners).toHaveLength(1);
    oldListener({ action: 'play' });
    expect(play).not.toHaveBeenCalled();
    listeners.forEach((handler) => handler({ action: 'play' }));
    expect(oldPlay).not.toHaveBeenCalled();
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith({ action: 'play' });
  } finally {
    Capacitor.getPlatform = getPlatform;
    resetSharedMediaSessionModuleState();
    mock.restore();
  }
});

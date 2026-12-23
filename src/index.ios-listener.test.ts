import { Capacitor } from '@capacitor/core';
import { expect, mock, test } from 'bun:test';

import type { ActionDetails } from './definitions';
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
    expect(nativeCalls).toEqual([true, true, false, true].map((enabled) => ({ action: 'play', enabled })));
  } finally {
    Capacitor.getPlatform = getPlatform;
    resetSharedMediaSessionModuleState();
    mock.restore();
  }
});

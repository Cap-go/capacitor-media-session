import { Capacitor } from '@capacitor/core';
import { expect, mock, test } from 'bun:test';

import { resetSharedMediaSessionModuleState } from './test-support/resets';
import { MediaSessionWeb } from './web';

for (const platform of ['web', 'ios']) {
  test(`removeAllListeners clears browser actions on ${platform} without a native plugin`, async () => {
    const { getPlatform } = Capacitor;
    const original = Object.getOwnPropertyDescriptor(navigator, 'mediaSession');
    const setActionHandler = mock(() => undefined);
    try {
      Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: { setActionHandler } });
      Capacitor.getPlatform = () => platform;
      const web = new MediaSessionWeb();
      mock.module('@capacitor/core', () => ({ Capacitor, registerPlugin: () => web }));
      const { MediaSession } = await import(`./index?browser-${crypto.randomUUID()}`);
      const handler = () => undefined;
      await MediaSession.setActionHandler({ action: 'play' }, handler);
      await MediaSession.setActionHandler({ action: 'stop' }, handler);
      await MediaSession.setActionHandler({ action: 'stop' }, null);
      await MediaSession.removeAllListeners();
      await MediaSession.removeAllListeners();
      expect(setActionHandler.mock.calls).toEqual([
        ['play', handler],
        ['stop', handler],
        ['stop', null],
        ['play', null],
      ]);
    } finally {
      if (original) Object.defineProperty(navigator, 'mediaSession', original);
      else Reflect.deleteProperty(navigator, 'mediaSession');
      Capacitor.getPlatform = getPlatform;
      resetSharedMediaSessionModuleState();
      mock.restore();
    }
  });
}

test('concurrent Capacitor factory calls share one browser action registry', async () => {
  let factory!: () => Promise<MediaSessionWeb>;
  try {
    mock.module('@capacitor/core', () => ({
      Capacitor,
      registerPlugin: (_name: string, implementations: { web: typeof factory }) => {
        factory = implementations.web;
        return {};
      },
    }));
    await import(`./index?factory-${crypto.randomUUID()}`);
    const [first, second] = await Promise.all([factory(), factory()]);
    expect(first).toBeInstanceOf(MediaSessionWeb);
    expect(second).toBe(first);
  } finally {
    mock.restore();
  }
});

import { Capacitor } from '@capacitor/core';
import { expect, mock, test } from 'bun:test';

import type { MediaSessionPlugin } from './definitions';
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

test('MediaSessionPlugin accepts mocks without removeAllListeners and MediaSessionWeb while MediaSession requires it', async () => {
  const mockPlugin: MediaSessionPlugin = {
    async setMetadata() {},
    async setPlaybackState() {},
    async setActionHandler() {},
    async setPositionState() {},
    async getPluginVersion() {
      return { version: '9.0.4' };
    },
  };
  const implementation: MediaSessionPlugin = new MediaSessionWeb();
  const { MediaSession } = await import(`./index?types-${crypto.randomUUID()}`);
  const removeAllListeners: () => Promise<void> = MediaSession.removeAllListeners;
  expect(typeof mockPlugin.setMetadata).toBe('function');
  expect(implementation).toBeInstanceOf(MediaSessionWeb);
  expect(typeof removeAllListeners).toBe('function');
});

test('unlinked iOS fallback adapter shares MediaSessionWeb action registry and tracks generations', async () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'mediaSession');
  const setActionHandler = mock(() => undefined);
  let implementations!: {
    web: () => Promise<MediaSessionWeb>;
    ios: () => Promise<{
      setActionHandler(
        options: { action: 'play' | 'pause' | 'stop' },
        handler: (() => void) | null,
      ): Promise<{ generation: number }>;
      setActionHandlerListener(options: {
        action: 'play' | 'pause' | 'stop';
        enabled: boolean;
        expectedGeneration: number;
      }): Promise<{ generation: number }>;
      removeAllListeners(): Promise<void>;
    }>;
  };
  try {
    Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: { setActionHandler } });
    mock.module('@capacitor/core', () => ({
      Capacitor,
      registerPlugin: (_name: string, impls: typeof implementations) => {
        implementations = impls;
        return {};
      },
    }));
    await import(`./index?ios-adapter-${crypto.randomUUID()}`);
    const [webImpl, iosImpl] = await Promise.all([implementations.web(), implementations.ios()]);
    const handler = () => undefined;
    await webImpl.setActionHandler({ action: 'play' }, handler);
    expect(await iosImpl.setActionHandler({ action: 'pause' }, handler)).toEqual({ generation: 0 });
    await iosImpl.removeAllListeners();
    expect(await iosImpl.setActionHandler({ action: 'stop' }, handler)).toEqual({ generation: 1 });
    await webImpl.removeAllListeners();
    await expect(
      iosImpl.setActionHandlerListener({ action: 'play', enabled: true, expectedGeneration: 1 }),
    ).rejects.toThrow('setActionHandlerListener is not implemented on web.');
    expect(setActionHandler.mock.calls).toEqual([
      ['play', handler],
      ['pause', handler],
      ['play', null],
      ['pause', null],
      ['stop', handler],
      ['stop', null],
    ]);
  } finally {
    if (original) Object.defineProperty(navigator, 'mediaSession', original);
    else Reflect.deleteProperty(navigator, 'mediaSession');
    resetSharedMediaSessionModuleState();
    mock.restore();
  }
});

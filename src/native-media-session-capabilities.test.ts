import { Capacitor } from '@capacitor/core';
import { describe, expect, test } from 'bun:test';

import {
  nativeMediaSessionPluginIsLinked,
  nativeMediaSessionSupportsActionHandlerEnabled,
  resetNativeMediaSessionCapabilityCacheForTesting,
} from './native-media-session-capabilities';
import type { PluginHeader } from './native-plugin-headers';

function withPluginHeaders(headers: PluginHeader[] | undefined, platform: string, run: () => void): void {
  const cap = Capacitor as unknown as {
    getPlatform: () => string;
    isNativePlatform: () => boolean;
    PluginHeaders?: PluginHeader[];
  };
  const previous = {
    getPlatform: Capacitor.getPlatform,
    isNativePlatform: Capacitor.isNativePlatform,
    headers: cap.PluginHeaders,
  };
  cap.getPlatform = () => platform;
  cap.isNativePlatform = () => platform === 'ios' || platform === 'android';
  cap.PluginHeaders = headers;
  try {
    run();
  } finally {
    cap.getPlatform = previous.getPlatform;
    cap.isNativePlatform = previous.isNativePlatform;
    cap.PluginHeaders = previous.headers;
    resetNativeMediaSessionCapabilityCacheForTesting();
  }
}

async function withPluginHeadersAsync(
  headers: PluginHeader[] | undefined,
  platform: string,
  run: () => Promise<void>,
): Promise<void> {
  const cap = Capacitor as unknown as {
    getPlatform: () => string;
    isNativePlatform: () => boolean;
    PluginHeaders?: PluginHeader[];
  };
  const previous = {
    getPlatform: Capacitor.getPlatform,
    isNativePlatform: Capacitor.isNativePlatform,
    headers: cap.PluginHeaders,
  };
  cap.getPlatform = () => platform;
  cap.isNativePlatform = () => platform === 'ios' || platform === 'android';
  cap.PluginHeaders = headers;
  try {
    await run();
  } finally {
    cap.getPlatform = previous.getPlatform;
    cap.isNativePlatform = previous.isNativePlatform;
    cap.PluginHeaders = previous.headers;
    resetNativeMediaSessionCapabilityCacheForTesting();
  }
}

describe('native-media-session-capabilities', () => {
  test('nativeMediaSessionPluginIsLinked uses PluginHeaders not web fallback', () => {
    withPluginHeaders(undefined, 'ios', () => {
      expect(nativeMediaSessionPluginIsLinked()).toBe(false);
    });
    withPluginHeaders([{ name: 'MediaSession', methods: [] }], 'ios', () => {
      expect(nativeMediaSessionPluginIsLinked()).toBe(true);
    });
  });

  test('does not cache transient diagnostic failures', async () => {
    await withPluginHeadersAsync([{ name: 'MediaSession', methods: [] }], 'ios', async () => {
      let attempts = 0;
      const read = async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('transient');
        }
        return {
          orphanMediaButtonGuardCount: 0,
          setActionHandlerHonorsEnabled: true,
        };
      };

      expect(await nativeMediaSessionSupportsActionHandlerEnabled(read)).toBe(false);
      expect(await nativeMediaSessionSupportsActionHandlerEnabled(read)).toBe(true);
      expect(attempts).toBe(2);
    });
  });

  test('nativeMediaSessionSupportsActionHandlerEnabled checks setActionHandlerHonorsEnabled', async () => {
    await withPluginHeadersAsync([{ name: 'MediaSession', methods: [] }], 'ios', async () => {
      const supports = await nativeMediaSessionSupportsActionHandlerEnabled(async () => ({
        orphanMediaButtonGuardCount: 0,
        setActionHandlerHonorsEnabled: true,
      }));
      expect(supports).toBe(true);
    });
    resetNativeMediaSessionCapabilityCacheForTesting();
    await withPluginHeadersAsync([{ name: 'MediaSession', methods: [] }], 'ios', async () => {
      const supports = await nativeMediaSessionSupportsActionHandlerEnabled(async () => ({
        orphanMediaButtonGuardCount: 0,
      }));
      expect(supports).toBe(false);
    });
  });
});

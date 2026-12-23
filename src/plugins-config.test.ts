import type { CapacitorConfig } from '@capacitor/cli';
import { describe, expect, test } from 'bun:test';

describe('PluginsConfig.MediaSession', () => {
  test('accepts foregroundService always with iosAutoConfigureAudioSession', () => {
    const config = {
      plugins: {
        MediaSession: {
          foregroundService: 'always',
          iosAutoConfigureAudioSession: true,
        },
      },
    } satisfies CapacitorConfig;

    expect(config.plugins?.MediaSession?.foregroundService).toBe('always');
  });
});

import { Capacitor } from '@capacitor/core';
import { expect, mock, test } from 'bun:test';

import type { ActionDetails } from './definitions';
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

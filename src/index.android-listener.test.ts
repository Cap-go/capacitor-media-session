import { Capacitor } from '@capacitor/core';
import { expect, mock, test } from 'bun:test';

import type { ActionDetails } from './definitions';
import type { PluginHeader } from './native-plugin-headers';
import { resetSharedMediaSessionModuleState } from './test-support/resets';

test('Android disable then enable after reset finishes enabled with one delivery', async () => {
  const cap = Capacitor as unknown as { getPlatform: () => string; PluginHeaders?: PluginHeader[] };
  const { getPlatform, PluginHeaders } = cap;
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
    async setActionHandlerListener(options: { enabled: boolean }) {
      calls.push(options.enabled);
      enabled = options.enabled;
      return { listenerValid: handlers.size > 0 };
    },
  };
  try {
    cap.getPlatform = () => 'android';
    cap.PluginHeaders = [{ name: 'MediaSession', methods: [{ name: 'setActionHandlerListener', rtype: 'promise' }] }];
    mock.module('@capacitor/core', () => ({ Capacitor, registerPlugin: () => native }));
    const { MediaSession } = await import(`./index?android-listener-${crypto.randomUUID()}`);
    const play = mock(() => undefined);
    await MediaSession.setActionHandler({ action: 'play' }, play);
    expect(enabled).toBe(true);
    handlers.clear();
    enabled = false;
    await Promise.all([
      MediaSession.setActionHandler({ action: 'play' }, null),
      MediaSession.setActionHandler({ action: 'play' }, play),
    ]);
    expect(calls).toEqual([true, false, false, true]);
    expect(enabled).toBe(true);
    expect(handlers.size).toBe(1);
    handlers.forEach((handler) => handler({ action: 'play' }));
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith({ action: 'play' });
  } finally {
    cap.getPlatform = getPlatform;
    cap.PluginHeaders = PluginHeaders;
    resetSharedMediaSessionModuleState();
    mock.restore();
  }
});

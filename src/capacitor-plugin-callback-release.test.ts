import { describe, expect, test } from 'bun:test';

import { releaseCapacitorPluginCallbackId } from './capacitor-plugin-callback-release';

describe('capacitor-plugin-callback-release', () => {
  test('uses Capacitor.removeListener when available', () => {
    let calls = 0;
    const scope = globalThis as unknown as {
      Capacitor?: {
        removeListener?: (plugin: string, id: string, event: string, cb: () => void) => void;
      };
    };
    const previous = scope.Capacitor;
    scope.Capacitor = {
      removeListener: (plugin, callbackId, eventName) => {
        calls += 1;
        expect(plugin).toBe('MediaSession');
        expect(callbackId).toBe('cb-1');
        expect(eventName).toBe('setActionHandler');
      },
    };

    releaseCapacitorPluginCallbackId('cb-1', 'setActionHandler');
    expect(calls).toBe(1);
    scope.Capacitor = previous;
  });
});

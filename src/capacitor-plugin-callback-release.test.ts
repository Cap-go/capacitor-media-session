import { expect, mock, test } from 'bun:test';

import { legacyAndroidActions } from './android-legacy-action-callbacks';

test('callback release falls back to nativeCallback removeListener', async () => {
  const scope = globalThis as { Capacitor?: unknown };
  const previous = scope.Capacitor;
  const nativeCallback = mock(() => '-1');
  try {
    scope.Capacitor = { nativeCallback };
    const actions = legacyAndroidActions(async (_options, callback) => (callback ? 'callback-native' : '-1'));
    await actions.set({ action: 'pause', enabled: true }, () => undefined);
    await actions.reset();
    expect(nativeCallback).toHaveBeenCalledTimes(1);
    expect(nativeCallback).toHaveBeenCalledWith('MediaSession', 'removeListener', {
      callbackId: 'callback-native',
      eventName: 'setActionHandler',
    });
  } finally {
    scope.Capacitor = previous;
  }
});

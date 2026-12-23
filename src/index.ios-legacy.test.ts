import { Capacitor } from '@capacitor/core';
import { afterEach, describe, expect, mock, test } from 'bun:test';

import { clearBridgeActionHandlers, peekBridgeActionHandler } from './action-handler-bridge';
import { legacyIosNativeTargetIsActive, resetLegacyIosNativeRegistrationForTesting } from './ios-legacy-action-handler';
import { resetIosSetActionHandlerTurnForTesting } from './ios-set-action-handler-turn';
import { resetNativeMediaSessionCapabilityCacheForTesting } from './native-media-session-capabilities';
import type { PluginHeader } from './native-plugin-headers';

const headers: PluginHeader[] = [
  {
    name: 'MediaSession',
    methods: [
      { name: 'setActionHandler', rtype: 'promise' },
      { name: 'getDiagnosticState', rtype: 'promise' },
    ],
  },
];

describe('MediaSession index iOS legacy path', () => {
  afterEach(() => {
    clearBridgeActionHandlers();
    resetLegacyIosNativeRegistrationForTesting();
    resetNativeMediaSessionCapabilityCacheForTesting();
    resetIosSetActionHandlerTurnForTesting();
    mock.restore();
  });

  test('replace then disable then re-enable uses production index routing', async () => {
    const cap = Capacitor as unknown as {
      getPlatform: () => string;
      isNativePlatform: () => boolean;
      PluginHeaders?: PluginHeader[];
    };
    cap.getPlatform = () => 'ios';
    cap.isNativePlatform = () => true;
    cap.PluginHeaders = headers;

    const nativeCalls: object[] = [];
    const registerPluginMock = mock(() => ({
      addListener: async () => ({ remove: async () => undefined }),
      getDiagnosticState: async () => ({ orphanMediaButtonGuardCount: 0 }),
      setActionHandler: mock((options: object) => {
        nativeCalls.push(options);
      }),
      setMetadata: async () => undefined,
      setPlaybackState: async () => undefined,
      setPositionState: async () => undefined,
      getPluginVersion: async () => ({ version: 'test' }),
    }));
    mock.module('@capacitor/core', () => ({
      Capacitor,
      registerPlugin: registerPluginMock,
    }));

    const { MediaSession } = await import(`./index?ios-legacy-index-${crypto.randomUUID()}`);

    const handlerA = mock(() => undefined);
    const handlerB = mock(() => undefined);
    await MediaSession.setActionHandler({ action: 'play' }, handlerA);
    await MediaSession.setActionHandler({ action: 'play' }, handlerB);
    await MediaSession.setActionHandler({ action: 'play' }, null);
    expect(legacyIosNativeTargetIsActive('play')).toBe(false);
    await MediaSession.setActionHandler({ action: 'play' }, handlerB);
    expect(legacyIosNativeTargetIsActive('play')).toBe(true);

    expect(nativeCalls).toEqual([{ action: 'play' }]);
    expect(peekBridgeActionHandler('play')).toBe(handlerB);
    handlerB({ action: 'play' });
    expect(handlerA).not.toHaveBeenCalled();
  });
});

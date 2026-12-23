import { describe, expect, test } from 'bun:test';

import { clearBridgeActionHandlers, peekBridgeActionHandler, setBridgeActionHandler } from './action-handler-bridge';
import {
  legacyIosNativeNeedsReattachAfterDisable,
  legacyIosNativeTargetIsActive,
  legacyIosNativeTargetIsTracked,
  markLegacyIosNativeTargetRegistered,
  markLegacyIosNativeTargetSuspended,
  resetLegacyIosNativeRegistrationForTesting,
  shouldAttemptLegacyIosNativeTarget,
} from './ios-legacy-action-handler';

/**
 * Mirrors legacy iOS branch in src/index.ts (Capacitor iOS linked, honors-enabled diagnostic false).
 */
async function simulateLegacyIosSetActionHandler(
  action: 'play',
  handler: (() => void) | null,
  native: (options: object) => Promise<void>,
): Promise<void> {
  const enabled = handler != null;
  if (!enabled) {
    if (legacyIosNativeTargetIsActive(action) || legacyIosNativeTargetIsTracked(action)) {
      await native({ action, enabled: false });
      markLegacyIosNativeTargetSuspended(action);
    }
    setBridgeActionHandler(action, handler);
    return;
  }
  if (shouldAttemptLegacyIosNativeTarget(action, true)) {
    await native({ action });
    markLegacyIosNativeTargetRegistered(action);
  } else if (legacyIosNativeNeedsReattachAfterDisable(action, true)) {
    await native({ action });
    markLegacyIosNativeTargetRegistered(action);
  }
  setBridgeActionHandler(action, handler);
}

describe('iOS legacy setActionHandler flow (index parity)', () => {
  test('handler replacement updates bridge without duplicate native registration', async () => {
    resetLegacyIosNativeRegistrationForTesting();
    clearBridgeActionHandlers();
    const nativeCalls: object[] = [];
    const native = async (options: object) => {
      nativeCalls.push(options);
    };
    const handlerA = () => undefined;
    const handlerB = () => undefined;

    await simulateLegacyIosSetActionHandler('play', handlerA, native);
    await simulateLegacyIosSetActionHandler('play', handlerB, native);

    expect(nativeCalls).toEqual([{ action: 'play' }]);
    expect(peekBridgeActionHandler('play')).toBe(handlerB);
  });

  test('disable unregisters native; re-enable uses one native attach sequence', async () => {
    resetLegacyIosNativeRegistrationForTesting();
    clearBridgeActionHandlers();
    const nativeCalls: object[] = [];
    const native = async (options: object) => {
      nativeCalls.push(options);
    };
    const handler = () => undefined;

    await simulateLegacyIosSetActionHandler('play', handler, native);
    await simulateLegacyIosSetActionHandler('play', null, native);
    expect(legacyIosNativeTargetIsActive('play')).toBe(false);

    await simulateLegacyIosSetActionHandler('play', handler, native);
    expect(nativeCalls).toEqual([{ action: 'play' }, { action: 'play', enabled: false }, { action: 'play' }]);
    expect(legacyIosNativeTargetIsActive('play')).toBe(true);
  });
});

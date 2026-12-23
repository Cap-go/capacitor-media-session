import { describe, expect, test } from 'bun:test';

import { clearBridgeActionHandlers, peekBridgeActionHandler } from './action-handler-bridge';
import { legacyIosNativeTargetIsActive, resetLegacyIosNativeRegistrationForTesting } from './ios-legacy-action-handler';
import { applyIosLinkedLegacySetActionHandler } from './ios-linked-legacy-set-action-handler';

describe('applyIosLinkedLegacySetActionHandler', () => {
  test('handler replacement updates bridge without duplicate native registration', async () => {
    resetLegacyIosNativeRegistrationForTesting();
    clearBridgeActionHandlers();
    const nativeCalls: object[] = [];
    const native = async (options: object) => {
      nativeCalls.push(options);
    };
    const handlerA = () => undefined;
    const handlerB = () => undefined;

    await applyIosLinkedLegacySetActionHandler({ action: 'play' }, handlerA, native);
    await applyIosLinkedLegacySetActionHandler({ action: 'play' }, handlerB, native);

    expect(nativeCalls).toEqual([{ action: 'play' }]);
    expect(peekBridgeActionHandler('play')).toBe(handlerB);
  });

  test('disable toggles JS only; re-enable does not register native again', async () => {
    resetLegacyIosNativeRegistrationForTesting();
    clearBridgeActionHandlers();
    const nativeCalls: object[] = [];
    const native = async (options: object) => {
      nativeCalls.push(options);
    };
    const handler = () => undefined;

    await applyIosLinkedLegacySetActionHandler({ action: 'play' }, handler, native);
    await applyIosLinkedLegacySetActionHandler({ action: 'play' }, null, native);
    expect(legacyIosNativeTargetIsActive('play')).toBe(false);

    await applyIosLinkedLegacySetActionHandler({ action: 'play' }, handler, native);
    expect(nativeCalls).toEqual([{ action: 'play' }]);
    expect(legacyIosNativeTargetIsActive('play')).toBe(true);
  });
});

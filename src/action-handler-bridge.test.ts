import { describe, expect, test } from 'bun:test';

import { dispatchBridgeActionHandler, setBridgeActionHandler } from './action-handler-bridge';
import { bridgeActionHandlerCount, clearBridgeActionHandlers } from './test-support/bridge';

describe('action-handler-bridge', () => {
  test('dispatches registered handler', () => {
    clearBridgeActionHandlers();
    let called = false;
    setBridgeActionHandler('pause', () => {
      called = true;
    });
    dispatchBridgeActionHandler({ action: 'pause' });
    expect(called).toBe(true);
  });

  test('replacing handler runs latest only', () => {
    clearBridgeActionHandlers();
    const outcomes: string[] = [];
    setBridgeActionHandler('play', () => outcomes.push('first'));
    setBridgeActionHandler('play', () => outcomes.push('second'));
    dispatchBridgeActionHandler({ action: 'play' });
    expect(outcomes).toEqual(['second']);
    expect(bridgeActionHandlerCount()).toBe(1);
  });

  test('null handler removes registration', () => {
    clearBridgeActionHandlers();
    setBridgeActionHandler('stop', () => undefined);
    setBridgeActionHandler('stop', null);
    dispatchBridgeActionHandler({ action: 'stop' });
    expect(bridgeActionHandlerCount()).toBe(0);
  });
});

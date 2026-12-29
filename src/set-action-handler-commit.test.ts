import { beforeEach, describe, expect, test } from 'bun:test';

import { setBridgeActionHandler } from './action-handler-bridge';
import { commitBridgeActionHandlerAfterNative } from './set-action-handler-commit';
import { clearBridgeActionHandlers, peekBridgeActionHandler } from './test-support/bridge';

describe('commitBridgeActionHandlerAfterNative', () => {
  const previous = () => undefined;
  const replacement = () => undefined;

  beforeEach(() => {
    clearBridgeActionHandlers();
    setBridgeActionHandler('play', previous);
  });

  function startReplacement() {
    const native = Promise.withResolvers<void>();
    const commit = commitBridgeActionHandlerAfterNative('play', replacement, () => native.promise);
    return { native, commit };
  }

  test('keeps the previous handler while native is pending, then commits the replacement', async () => {
    const { native, commit } = startReplacement();
    expect(peekBridgeActionHandler('play')).toBe(previous);
    native.resolve();
    await commit;
    expect(peekBridgeActionHandler('play')).toBe(replacement);
  });

  test('keeps the previous handler while native is pending and after it rejects', async () => {
    const { native, commit } = startReplacement();
    expect(peekBridgeActionHandler('play')).toBe(previous);
    native.reject(new Error('native rejected'));
    await expect(commit).rejects.toThrow('native rejected');
    expect(peekBridgeActionHandler('play')).toBe(previous);
  });
});

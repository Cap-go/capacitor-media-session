import { describe, expect, test } from 'bun:test';

import { clearBridgeActionHandlers, peekBridgeActionHandler } from './action-handler-bridge';
import { commitBridgeActionHandlerAfterNative } from './set-action-handler-commit';

describe('commitBridgeActionHandlerAfterNative', () => {
  test('updates bridge only after native resolves', async () => {
    clearBridgeActionHandlers();
    const first = () => undefined;
    await commitBridgeActionHandlerAfterNative('play', first, async () => undefined);
    expect(peekBridgeActionHandler('play')).toBe(first);
  });

  test('keeps previous handler when native rejects', async () => {
    clearBridgeActionHandlers();
    const first = () => undefined;
    const second = () => undefined;
    await commitBridgeActionHandlerAfterNative('play', first, async () => undefined);

    await expect(
      commitBridgeActionHandlerAfterNative('play', second, async () => {
        throw new Error('native rejected');
      }),
    ).rejects.toThrow('native rejected');

    expect(peekBridgeActionHandler('play')).toBe(first);
  });
});

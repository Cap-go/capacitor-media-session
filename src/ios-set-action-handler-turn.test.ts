import { afterEach, describe, expect, test } from 'bun:test';

import { runIosSetActionHandlerTurn } from './ios-set-action-handler-turn';
import { resetSharedMediaSessionModuleState } from './test-support/resets';

describe('ios-set-action-handler-turn', () => {
  afterEach(() => {
    resetSharedMediaSessionModuleState();
  });

  test('serializes concurrent setActionHandler turns', async () => {
    resetSharedMediaSessionModuleState();
    const order: number[] = [];
    let releaseFirst!: () => void;
    const firstBlocked = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = runIosSetActionHandlerTurn(async () => {
      await firstBlocked;
      order.push(1);
      return 'a';
    });
    const second = runIosSetActionHandlerTurn(async () => {
      order.push(2);
      return 'b';
    });

    await Promise.resolve();
    expect(order).toEqual([]);

    releaseFirst();
    const [a, b] = await Promise.all([first, second]);
    expect(order).toEqual([1, 2]);
    expect(a).toBe('a');
    expect(b).toBe('b');
  });
});

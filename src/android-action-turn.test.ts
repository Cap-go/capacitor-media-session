import { afterEach, describe, expect, test } from 'bun:test';

import { runAndroidActionTurn } from './android-action-turn';
import { resetSharedMediaSessionModuleState } from './test-support/resets';

describe('android-action-turn', () => {
  afterEach(() => {
    resetSharedMediaSessionModuleState();
  });

  test('serializes concurrent turns per action', async () => {
    resetSharedMediaSessionModuleState();
    const order: number[] = [];
    let releaseFirst!: () => void;
    const firstBlocked = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = runAndroidActionTurn('play', async () => {
      await firstBlocked;
      order.push(1);
    });
    const second = runAndroidActionTurn('play', async () => {
      order.push(2);
    });

    await Promise.resolve();
    expect(order).toEqual([]);

    releaseFirst();
    await Promise.all([first, second]);
    expect(order).toEqual([1, 2]);
  });
});

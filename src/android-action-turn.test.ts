import { afterEach, describe, expect, test } from 'bun:test';

import { runAndroidActionTurn, runAndroidListenerReset } from './android-action-turn';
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

  test('Android listener reset separates earlier and later registrations across actions', async () => {
    const calls: string[] = [];
    const record = (action: string) => async () => {
      calls.push(action);
    };
    await Promise.all([
      runAndroidActionTurn('play', record('play')),
      runAndroidListenerReset(record('reset')),
      runAndroidActionTurn('pause', record('pause')),
    ]);
    expect(calls).toEqual(['play', 'reset', 'pause']);
  });

  test('reset waits for queued registrations on the same action', async () => {
    const calls: string[] = [];
    const first = runAndroidActionTurn('play', async () => {
      calls.push('first');
    });
    const queued = runAndroidActionTurn('play', async () => {
      calls.push('queued');
    });
    const reset = runAndroidListenerReset(async () => {
      calls.push('reset');
    });
    await Promise.all([first, queued, reset]);
    expect(calls).toEqual(['first', 'queued', 'reset']);
  });
});

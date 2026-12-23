import { afterEach, describe, expect, test } from 'bun:test';

import { runListenerTurn } from './action-handler-state';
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

    const first = runListenerTurn(async () => {
      await firstBlocked;
      order.push(1);
    });
    const second = runListenerTurn(async () => {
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
      runListenerTurn(record('play')),
      runListenerTurn(record('reset')),
      runListenerTurn(record('pause')),
    ]);
    expect(calls).toEqual(['play', 'reset', 'pause']);
  });

  test('reset waits for queued registrations on the same action', async () => {
    const calls: string[] = [];
    const first = runListenerTurn(async () => {
      calls.push('first');
    });
    const queued = runListenerTurn(async () => {
      calls.push('queued');
    });
    const reset = runListenerTurn(async () => {
      calls.push('reset');
    });
    await Promise.all([first, queued, reset]);
    expect(calls).toEqual(['first', 'queued', 'reset']);
  });
});

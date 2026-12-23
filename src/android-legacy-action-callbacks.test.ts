import { describe, expect, test } from 'bun:test';

import {
  androidLegacyCallbackCountForTesting,
  peekAndroidLegacyReleaseForTesting,
  releaseAndroidLegacyActionCallback,
  resetAndroidLegacyRegistrationTurnForTesting,
  runAndroidLegacyActionTurn,
  trackAndroidLegacyActionCallbackFromRegistration,
} from './android-legacy-action-callbacks';

describe('android-legacy-action-callbacks', () => {
  test('release invokes Capacitor handle.remove', async () => {
    resetAndroidLegacyRegistrationTurnForTesting();
    let removeCalls = 0;
    const handle = {
      remove: () => {
        removeCalls += 1;
      },
    };

    await trackAndroidLegacyActionCallbackFromRegistration('play', Promise.resolve(handle));
    expect(androidLegacyCallbackCountForTesting()).toBe(1);

    await releaseAndroidLegacyActionCallback('play');
    expect(androidLegacyCallbackCountForTesting()).toBe(0);
    expect(removeCalls).toBe(1);
  });

  test('does not track string callback ids without a remove handle', async () => {
    resetAndroidLegacyRegistrationTurnForTesting();

    await trackAndroidLegacyActionCallbackFromRegistration('pause', Promise.resolve('callback-cap-9'));

    expect(androidLegacyCallbackCountForTesting()).toBe(0);
    expect(peekAndroidLegacyReleaseForTesting('pause')).toBeUndefined();
  });

  test('serializes concurrent legacy turns per action', async () => {
    resetAndroidLegacyRegistrationTurnForTesting();
    const order: number[] = [];
    let releaseFirst!: () => void;
    const firstBlocked = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = runAndroidLegacyActionTurn('play', async () => {
      await firstBlocked;
      order.push(1);
    });
    const second = runAndroidLegacyActionTurn('play', async () => {
      order.push(2);
    });

    await Promise.resolve();
    expect(order).toEqual([]);

    releaseFirst();
    await Promise.all([first, second]);
    expect(order).toEqual([1, 2]);
  });
});

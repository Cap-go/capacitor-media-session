import { describe, expect, test } from 'bun:test';

import {
  androidLegacyCallbackCountForTesting,
  forgetAndroidLegacyActionCallback,
  releaseAndroidLegacyActionCallback,
  resetAndroidLegacyRegistrationTurnForTesting,
  runAndroidLegacyActionTurn,
  trackAndroidLegacyActionCallback,
  trackAndroidLegacyActionCallbackFromRegistration,
} from './android-legacy-action-callbacks';

describe('android-legacy-action-callbacks', () => {
  test('tracks and releases callback ids without fromNative', () => {
    let fromNativeCalls = 0;
    const scope = globalThis as unknown as { Capacitor?: { fromNative?: () => void } };
    const previous = scope.Capacitor;
    scope.Capacitor = {
      fromNative: () => {
        fromNativeCalls += 1;
      },
    };

    trackAndroidLegacyActionCallback('play', 'callback-7');
    expect(androidLegacyCallbackCountForTesting()).toBe(1);

    releaseAndroidLegacyActionCallback('play');
    expect(androidLegacyCallbackCountForTesting()).toBe(0);
    expect(fromNativeCalls).toBe(0);

    scope.Capacitor = previous;
  });

  test('resolves Promise registration to callback id (Capacitor 9)', async () => {
    resetAndroidLegacyRegistrationTurnForTesting();
    forgetAndroidLegacyActionCallback('pause');

    await trackAndroidLegacyActionCallbackFromRegistration('pause', Promise.resolve('callback-cap-9'));

    expect(androidLegacyCallbackCountForTesting()).toBe(1);
    releaseAndroidLegacyActionCallback('pause');
    expect(androidLegacyCallbackCountForTesting()).toBe(0);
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

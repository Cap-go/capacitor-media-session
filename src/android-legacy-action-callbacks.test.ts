import { afterEach, describe, expect, test } from 'bun:test';

import {
  releaseAndroidLegacyActionCallback,
  runAndroidLegacyActionTurn,
  trackAndroidLegacyActionCallback,
  trackAndroidLegacyActionCallbackFromRegistration,
} from './android-legacy-action-callbacks';
import {
  androidLegacyCallbackReleaseCount,
  clearAndroidLegacyRegistrationTurn,
  releaseCapacitorSetActionHandlerCallbackId,
} from './test-support/android-legacy-test-api';
import { resetSharedMediaSessionModuleState } from './test-support/resets';

describe('android-legacy-action-callbacks', () => {
  afterEach(() => {
    resetSharedMediaSessionModuleState();
  });

  test('tracks and releases callback ids without fromNative', () => {
    clearAndroidLegacyRegistrationTurn();
    let fromNativeCalls = 0;
    let removeListenerCalls = 0;
    const scope = globalThis as unknown as {
      Capacitor?: {
        fromNative?: () => void;
        removeListener?: (plugin: string, id: string, event: string, cb: () => void) => void;
      };
    };
    const previous = scope.Capacitor;
    scope.Capacitor = {
      fromNative: () => {
        fromNativeCalls += 1;
      },
      removeListener: (_plugin, callbackId) => {
        removeListenerCalls += 1;
        expect(callbackId).toBe('callback-7');
      },
    };

    trackAndroidLegacyActionCallback('play', 'callback-7');
    expect(androidLegacyCallbackReleaseCount()).toBe(1);

    releaseAndroidLegacyActionCallback('play');
    expect(androidLegacyCallbackReleaseCount()).toBe(0);
    expect(fromNativeCalls).toBe(0);
    expect(removeListenerCalls).toBe(1);

    scope.Capacitor = previous;
  });

  test('resolves Promise registration to callback id (Capacitor 9)', async () => {
    clearAndroidLegacyRegistrationTurn();
    let removeListenerCalls = 0;
    const scope = globalThis as unknown as {
      Capacitor?: {
        removeListener?: (plugin: string, id: string, event: string, cb: () => void) => void;
      };
    };
    const previous = scope.Capacitor;
    scope.Capacitor = {
      removeListener: (_plugin, callbackId) => {
        removeListenerCalls += 1;
        expect(callbackId).toBe('callback-cap-9');
      },
    };

    await releaseAndroidLegacyActionCallback('pause');
    await trackAndroidLegacyActionCallbackFromRegistration('pause', Promise.resolve('callback-cap-9'));

    expect(androidLegacyCallbackReleaseCount()).toBe(1);
    await releaseAndroidLegacyActionCallback('pause');
    expect(androidLegacyCallbackReleaseCount()).toBe(0);
    expect(removeListenerCalls).toBe(1);

    scope.Capacitor = previous;
  });

  test('release invokes Capacitor handle.remove', async () => {
    clearAndroidLegacyRegistrationTurn();
    let removeCalls = 0;
    const handle = {
      remove: () => {
        removeCalls += 1;
      },
    };

    await trackAndroidLegacyActionCallbackFromRegistration('play', Promise.resolve(handle));
    expect(androidLegacyCallbackReleaseCount()).toBe(1);

    await releaseAndroidLegacyActionCallback('play');
    expect(androidLegacyCallbackReleaseCount()).toBe(0);
    expect(removeCalls).toBe(1);
  });

  test('serializes concurrent legacy turns per action', async () => {
    clearAndroidLegacyRegistrationTurn();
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

  test('capacitor callback id release uses removeListener bridge API', () => {
    let nativeCallbackCalls = 0;
    const scope = globalThis as unknown as {
      Capacitor?: {
        nativeCallback: (plugin: string, method: string, options?: object) => string;
      };
    };
    const previous = scope.Capacitor;
    scope.Capacitor = {
      nativeCallback: (plugin, method, options) => {
        nativeCallbackCalls += 1;
        expect(plugin).toBe('MediaSession');
        expect(method).toBe('removeListener');
        expect(options).toEqual({ callbackId: 'callback-native', eventName: 'setActionHandler' });
        return '-1';
      },
    };

    releaseCapacitorSetActionHandlerCallbackId('callback-native');
    expect(nativeCallbackCalls).toBe(1);
    scope.Capacitor = previous;
  });
});

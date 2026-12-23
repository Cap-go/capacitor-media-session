import { describe, expect, test } from 'bun:test';

import {
  androidLegacyCallbackCountForTesting,
  releaseAndroidLegacyActionCallback,
  trackAndroidLegacyActionCallback,
  trackAndroidLegacyActionCallbackFromRegistration,
} from './android-legacy-action-callbacks';

describe('android-legacy-action-callbacks', () => {
  test('tracks and releases callback ids', () => {
    trackAndroidLegacyActionCallback('play', 'callback-7');
    expect(androidLegacyCallbackCountForTesting()).toBe(1);

    releaseAndroidLegacyActionCallback('play');
    expect(androidLegacyCallbackCountForTesting()).toBe(0);
  });

  test('resolves Promise registration to callback id (Capacitor 9)', async () => {
    releaseAndroidLegacyActionCallback('pause');

    await trackAndroidLegacyActionCallbackFromRegistration('pause', Promise.resolve('callback-cap-9'));

    expect(androidLegacyCallbackCountForTesting()).toBe(1);
    releaseAndroidLegacyActionCallback('pause');
    expect(androidLegacyCallbackCountForTesting()).toBe(0);
  });
});

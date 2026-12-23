import { describe, expect, test } from 'bun:test';

import {
  androidLegacyCallbackCountForTesting,
  releaseAndroidLegacyActionCallback,
  trackAndroidLegacyActionCallback,
} from './android-legacy-action-callbacks';

describe('android-legacy-action-callbacks', () => {
  test('tracks and releases callback ids', () => {
    trackAndroidLegacyActionCallback('play', 'callback-7');
    expect(androidLegacyCallbackCountForTesting()).toBe(1);

    releaseAndroidLegacyActionCallback('play');
    expect(androidLegacyCallbackCountForTesting()).toBe(0);
  });
});

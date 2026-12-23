import { describe, expect, test } from 'bun:test';

import {
  resetLegacyIosNativeRegistrationForTesting,
  shouldRegisterLegacyIosNativeTarget,
} from './ios-legacy-action-handler';

describe('ios-legacy-action-handler', () => {
  test('registers native target once per action until disabled', () => {
    resetLegacyIosNativeRegistrationForTesting();

    expect(shouldRegisterLegacyIosNativeTarget('play', true)).toBe(true);
    expect(shouldRegisterLegacyIosNativeTarget('play', true)).toBe(false);
    expect(shouldRegisterLegacyIosNativeTarget('play', false)).toBe(false);
    expect(shouldRegisterLegacyIosNativeTarget('play', true)).toBe(false);
  });
});

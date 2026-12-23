import { describe, expect, test } from 'bun:test';

import {
  markLegacyIosNativeTargetRegistered,
  resetLegacyIosNativeRegistrationForTesting,
  shouldAttemptLegacyIosNativeTarget,
  shouldRegisterLegacyIosNativeTarget,
} from './ios-legacy-action-handler';

describe('ios-legacy-action-handler', () => {
  test('shouldAttempt stays true until mark after native success', () => {
    resetLegacyIosNativeRegistrationForTesting();

    expect(shouldAttemptLegacyIosNativeTarget('play', true)).toBe(true);
    expect(shouldAttemptLegacyIosNativeTarget('play', true)).toBe(true);
    markLegacyIosNativeTargetRegistered('play');
    expect(shouldAttemptLegacyIosNativeTarget('play', true)).toBe(false);
    expect(shouldAttemptLegacyIosNativeTarget('play', false)).toBe(false);
  });

  test('registers native target once per action until disabled', () => {
    resetLegacyIosNativeRegistrationForTesting();

    expect(shouldRegisterLegacyIosNativeTarget('play', true)).toBe(true);
    expect(shouldRegisterLegacyIosNativeTarget('play', true)).toBe(false);
    expect(shouldRegisterLegacyIosNativeTarget('play', false)).toBe(false);
    expect(shouldRegisterLegacyIosNativeTarget('play', true)).toBe(true);
  });
});
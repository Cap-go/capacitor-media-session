import { afterEach, describe, expect, test } from 'bun:test';

import {
  legacyIosNativeNeedsReattachAfterDisable,
  markLegacyIosNativeTargetRegistered,
  markLegacyIosNativeTargetSuspended,
  resetLegacyIosNativeRegistrationForTesting,
  shouldAttemptLegacyIosNativeTarget,
  shouldRegisterLegacyIosNativeTarget,
} from './ios-legacy-action-handler';

describe('ios-legacy-action-handler', () => {
  afterEach(() => {
    resetLegacyIosNativeRegistrationForTesting();
  });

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
    expect(shouldRegisterLegacyIosNativeTarget('play', true)).toBe(false);
  });

  test('reattach needed after suspend on disable', () => {
    resetLegacyIosNativeRegistrationForTesting();
    markLegacyIosNativeTargetRegistered('play');
    markLegacyIosNativeTargetSuspended('play');
    expect(legacyIosNativeNeedsReattachAfterDisable('play', true)).toBe(true);
    expect(shouldAttemptLegacyIosNativeTarget('play', true)).toBe(false);
  });
});

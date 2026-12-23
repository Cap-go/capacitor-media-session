import { expect, test } from 'bun:test';

for (const platform of [
  'web',
  'android',
  'android-reset',
  'android-direct',
  'ios-reset',
  'ios-legacy',
  'ios-legacy-passthrough',
  'ios-legacy-same-main',
  'ios-legacy-same',
  'ios-legacy-direct',
  'ios-reset-during',
  'android-reset-during',
]) {
  test(`real Capacitor 9 proxy handles ${platform} listener lifetime`, () => {
    // Each run needs a fresh Capacitor registry, independent of other tests' module mocks.
    const result = Bun.spawnSync([process.execPath, import.meta.dir + '/test-support/proxy.ts', platform]);
    expect(result.stderr.toString()).toBe('');
    expect(result.exitCode).toBe(0);
  });
}

test('legacy native delivery stays within the released proxy baseline across reset and reload', () => {
  const result = Bun.spawnSync([process.execPath, import.meta.dir + '/test-support/legacy.ts']);
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
});

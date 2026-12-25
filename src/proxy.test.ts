import { expect, test } from 'bun:test';

for (const platform of [
  'web',
  'android',
  'android-handoff-main',
  'android-handoff',
  'android-reset',
  'android-direct',
  'android-bulk-removal',
  'android-old-main',
  'android-old',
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

for (const [platform, js, native, handler, listener] of [
  ['android', 'main', 'main', 1, 0],
  ['android', 'head', 'main', 1, 0],
  ['android', 'main', 'updated', 1, 0],
  ['android', 'head', 'updated', 1, 0],
  // iOS main never calls the handler, so its apps rely on the listener. Issue #68 adds the handler call.
  ['ios', 'main', 'main', 0, 1],
  ['ios', 'main', 'updated', 0, 1],
  ['ios', 'head', 'main', 1, 1],
  ['ios', 'head', 'updated', 1, 1],
] as const) {
  test(`one tap with a handler and a direct listener on ${platform}: ${js} JS on ${native} native`, () => {
    const script = import.meta.dir + '/test-support/proxy.ts';
    const result = Bun.spawnSync([process.execPath, script, 'both', platform, js, native]);
    expect(result.stderr.toString()).toBe('');
    expect(JSON.parse(result.stdout.toString())).toEqual({ handler, listener });
    expect(result.exitCode).toBe(0);
  });
}

for (const platform of ['ios', 'android']) {
  for (const js of ['main', 'head']) {
    test(`remove() on the promise from addListener removes the listener on ${platform} with ${js} JS`, () => {
      const script = import.meta.dir + '/test-support/proxy.ts';
      const result = Bun.spawnSync([process.execPath, script, 'promise-remove', platform, js]);
      expect(result.stderr.toString()).toBe('');
      expect(result.exitCode).toBe(0);
    });
  }
}

for (const platform of ['ios', 'android']) {
  for (const js of ['main', 'head']) {
    for (const resets of [1, 2, 3]) {
      test(`${resets} native resets during one registration on ${platform} do not reject with ${js} JS`, () => {
        const script = import.meta.dir + '/test-support/proxy.ts';
        const result = Bun.spawnSync([process.execPath, script, 'resets', platform, String(resets), js]);
        expect(result.stderr.toString()).toBe('');
        expect(result.exitCode).toBe(0);
      });
    }
  }
}

test('legacy native delivery stays within the released proxy baseline across reset and reload', () => {
  const result = Bun.spawnSync([process.execPath, import.meta.dir + '/test-support/legacy.ts']);
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
});

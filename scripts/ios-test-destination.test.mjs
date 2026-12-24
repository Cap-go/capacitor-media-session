import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createSimctl, runTests, withIosTestDestination } from './ios-test-destination.mjs';

const phone = { identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17' };
const tablet = { identifier: 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro' };
const script = new URL('./ios-test-destination.mjs', import.meta.url);
const runtime = {
  identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-26-10',
  version: '26.10',
  isAvailable: true,
};

function mockSimctl(inventory, devices = {}) {
  const calls = [];
  function run(...args) {
    calls.push(args);
    if (args[0] === 'list') return JSON.stringify(args[1] === 'devices' ? { devices } : inventory);
    if (args[0] === 'create') return 'new-id\n';
    if (['boot', 'shutdown', 'delete'].includes(args[0])) return '';
    throw new Error(`Unexpected simctl command: ${args}`);
  }
  return { calls, run };
}

test('reuses the first available iOS device without creating or booting', async () => {
  const { calls, run } = mockSimctl(
    {},
    {
      'watchOS-27': [{ isAvailable: true, udid: 'watch' }],
      'iOS-25': [{ isAvailable: true, udid: 'older' }],
      'iOS-26': [
        { isAvailable: true, name: 'MediaSession Tests (temporary) 123', udid: 'busy' },
        { isAvailable: false, udid: 'offline' },
        { isAvailable: true, udid: 'existing' },
      ],
    },
  );
  assert.equal(await withIosTestDestination((destination) => destination, run), 'platform=iOS Simulator,id=existing');
  assert.deepEqual(calls, [['list', 'devices', 'available', '-j']]);
});

test('overlapping runs reserve distinct devices, fall back when busy and release on failure', async () => {
  const first = `first-${process.pid}`;
  const second = `second-${process.pid}`;
  const { calls, run } = mockSimctl(
    { runtimes: [runtime], devicetypes: [phone] },
    { 'iOS-16-0': [first, second].map((udid) => ({ isAvailable: true, udid })) },
  );
  const select = () => withIosTestDestination((destination) => destination, run);
  await assert.rejects(
    withIosTestDestination(async (outer) => {
      assert.equal(outer, `platform=iOS Simulator,id=${first}`);
      await withIosTestDestination(async (inner) => {
        assert.equal(inner, `platform=iOS Simulator,id=${second}`);
        assert.equal(await select(), 'platform=iOS Simulator,id=new-id');
      }, run);
      assert.equal(await select(), `platform=iOS Simulator,id=${second}`);
      throw new Error('test failed');
    }, run),
    /test failed/,
  );
  assert.equal(await select(), `platform=iOS Simulator,id=${first}`);
  assert.deepEqual(
    calls.filter(([cmd]) => ['shutdown', 'delete'].includes(cmd)),
    [
      ['shutdown', 'new-id'],
      ['delete', 'new-id'],
    ],
  );
});

test('a process exiting without cleanup does not block the next reservation', async () => {
  const udid = `abandoned-${process.pid}`;
  const devices = { 'iOS-26': [{ isAvailable: true, udid }] };
  const abandon = `
    import { withIosTestDestination } from ${JSON.stringify(script.href)};
    await withIosTestDestination(() => process.exit(0), () => process.argv[1]);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', abandon, JSON.stringify({ devices })], {
    timeout: 5000,
  });
  const { run } = mockSimctl({}, devices);
  assert.equal(await withIosTestDestination((destination) => destination, run), `platform=iOS Simulator,id=${udid}`);
});

test('skips devices below iOS 16 and rejects old fallback runtimes', async () => {
  const old = { ...runtime, identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-15-7', version: '15.7' };
  const devices = { [old.identifier]: [{ isAvailable: true, udid: 'too-old' }] };
  const { run } = mockSimctl({ runtimes: [old, runtime], devicetypes: [phone] }, devices);
  assert.equal(await withIosTestDestination((destination) => destination, run), 'platform=iOS Simulator,id=new-id');
  const unsupported = mockSimctl({ runtimes: [old], devicetypes: [phone] }, devices);
  await assert.rejects(withIosTestDestination(assert.fail, unsupported.run), /No available iOS simulator runtime/);
  assert.equal(unsupported.calls.length, 2);
});

test('creates and boots a compatible iPhone on the newest available iOS runtime', async () => {
  const { calls, run } = mockSimctl({
    runtimes: [
      { ...runtime, identifier: 'SimRuntime.iOS-26-9', version: '26.9' },
      { ...runtime, supportedDeviceTypes: [tablet, phone] },
      { ...runtime, identifier: 'SimRuntime.iOS-27', version: '27', isAvailable: false },
      { ...runtime, identifier: 'SimRuntime.tvOS-28', version: '28' },
    ],
  });
  assert.equal(await withIosTestDestination((destination) => destination, run), 'platform=iOS Simulator,id=new-id');
  assert.deepEqual(calls, [
    ['list', 'devices', 'available', '-j'],
    ['list', '-j'],
    ['create', 'MediaSession Tests (temporary) ' + process.pid, phone.identifier, runtime.identifier],
    ['boot', 'new-id'],
    ['shutdown', 'new-id'],
    ['delete', 'new-id'],
  ]);
});

test('reports a missing iOS runtime before creating a device', async () => {
  const { calls, run } = mockSimctl({ runtimes: [], devicetypes: [phone] });
  await assert.rejects(
    withIosTestDestination((destination) => destination, run),
    /No available iOS simulator runtime/,
  );
  assert.equal(calls.length, 2);
});

test('reports missing compatible iPhone types before creating a device', async () => {
  const { calls, run } = mockSimctl({
    runtimes: [runtime],
    devicetypes: [tablet, { ...phone, isAvailable: false }, { ...phone, minRuntimeVersionString: '27.0' }],
  });
  await assert.rejects(
    withIosTestDestination((destination) => destination, run),
    /No compatible iPhone device type for iOS 26.10/,
  );
  assert.equal(calls.length, 2);
});

test('uses the installed device list when the runtime omits supported types', async () => {
  const { run } = mockSimctl({
    runtimes: [runtime],
    devicetypes: [{ ...phone, minRuntimeVersionString: '26.10.0' }],
  });
  assert.equal(await withIosTestDestination((destination) => destination, run), 'platform=iOS Simulator,id=new-id');
});

for (const failure of ['timeout', 'empty output']) {
  test(`recovers only the newly created simulator on create failure (${failure})`, async () => {
    const name = 'MediaSession Tests (temporary) ' + process.pid;
    const old = { name, udid: 'pre-existing' };
    const devices = { [runtime.identifier]: [old, { name: name + '0', udid: 'other-run' }] };
    const { calls, run } = mockSimctl({ runtimes: [runtime], devicetypes: [phone], devices }, devices);
    const partial = (...args) => {
      if (args[0] !== 'create') return run(...args);
      assert.equal(args[1], name);
      devices[runtime.identifier].push({ name, udid: 'partial' });
      if (failure === 'timeout') throw Object.assign(new Error('create timed out'), { stdout: '' });
      return '  ';
    };
    await assert.rejects(
      withIosTestDestination(assert.fail, partial),
      failure === 'timeout' ? /create timed out/ : /no simulator UDID/,
    );
    assert.deepEqual(
      calls.filter(([cmd]) => cmd === 'delete'),
      [['delete', 'partial']],
    );
  });
}

test('deletes the created device even if boot fails', async () => {
  const { calls, run } = mockSimctl({ runtimes: [runtime], devicetypes: [phone] });
  await assert.rejects(
    withIosTestDestination(assert.fail, (...args) => {
      if (args[0] === 'boot') throw new Error('boot failed');
      return run(...args);
    }),
    /boot failed/,
  );
  assert.deepEqual(calls.at(-1), ['delete', 'new-id']);
});

test('SIGTERM during simulator boot cleans up without launching XCTest', () => {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-interrupt-'));
  try {
    writeFileSync(join(dir, 'xcodebuild'), '#!/bin/sh\necho "$@" >> commands\n', { mode: 0o700 });
    writeFileSync(
      join(dir, 'xcrun'),
      `#!/bin/sh
echo "$2" >> commands
case "$2" in
  list) echo '${JSON.stringify({ devices: {}, runtimes: [runtime], devicetypes: [phone] })}' ;;
  create) echo new-id ;;
  boot) kill -TERM "$PPID" ;;
esac
`,
      { mode: 0o700 },
    );
    const result = spawnSync(process.execPath, [fileURLToPath(script)], {
      cwd: dir,
      env: { ...process.env, PATH: dir },
      encoding: 'utf8',
      timeout: 5000,
      killSignal: 'SIGKILL',
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /aborted/i);
    assert.doesNotMatch(result.stdout, /platform=iOS Simulator/);
    assert.deepEqual(readFileSync(join(dir, 'commands'), 'utf8').trim().split('\n'), [
      '-scheme CapgoCapacitorMediaSession -destination generic/platform=iOS build',
      'list',
      'list',
      'create',
      'boot',
      'shutdown',
      'delete',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('waits for XCTest and cleans up after a failed run', async () => {
  const { calls, run } = mockSimctl({ runtimes: [runtime], devicetypes: [phone] });
  await assert.rejects(
    withIosTestDestination(async () => {
      await Promise.resolve();
      assert.deepEqual(calls.at(-1), ['boot', 'new-id']);
      throw new Error('test failed');
    }, run),
    /test failed/,
  );
  assert.deepEqual(calls.slice(-2), [
    ['shutdown', 'new-id'],
    ['delete', 'new-id'],
  ]);
});

test('terminates stalled XCTest and releases the temporary simulator', { timeout: 5000 }, async () => {
  const { calls, run } = mockSimctl({ runtimes: [runtime], devicetypes: [phone] });
  const launch = (command, args, options) => {
    assert.equal(command, 'xcodebuild');
    assert.equal(args[0], 'test');
    assert.equal(options.timeout, 600_000);
    return spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { ...options, timeout: 50 });
  };
  await assert.rejects(
    withIosTestDestination((destination) => runTests(destination, new AbortController().signal, launch), run),
    /xcodebuild test failed \(SIGKILL\)/,
  );
  assert.deepEqual(calls.slice(-2), [
    ['shutdown', 'new-id'],
    ['delete', 'new-id'],
  ]);
});

test('bounds every simctl command and deletes the simulator after a boot timeout', async () => {
  const { calls, run } = mockSimctl({ runtimes: [runtime], devicetypes: [phone] });
  const simctl = createSimctl((command, [tool, ...args], options) => {
    assert.equal(command, 'xcrun');
    assert.equal(tool, 'simctl');
    assert.equal(options.timeout, 600_000);
    assert.equal(options.killSignal, 'SIGKILL');
    if (args[0] === 'boot') {
      return execFileSync(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { ...options, timeout: 50 });
    }
    return run(...args);
  });
  await assert.rejects(withIosTestDestination(assert.fail, simctl), { code: 'ETIMEDOUT' });
  assert.deepEqual(calls.at(-1), ['delete', 'new-id']);
});

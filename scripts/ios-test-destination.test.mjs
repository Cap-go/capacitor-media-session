import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import test from 'node:test';

import { createSimctl, runTests, withIosTestDestination } from './ios-test-destination.mjs';

const phone = { identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17' };
const tablet = { identifier: 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro' };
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

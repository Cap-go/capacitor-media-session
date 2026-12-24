import assert from 'node:assert/strict';
import test from 'node:test';

import { iosTestDestination } from './ios-test-destination.mjs';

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
    if (args[0] === 'boot') return '';
    throw new Error(`Unexpected simctl command: ${args}`);
  }
  return { calls, run };
}

test('reuses the first available iOS device without creating or booting', () => {
  const { calls, run } = mockSimctl(
    {},
    {
      'watchOS-27': [{ isAvailable: true, udid: 'watch' }],
      'iOS-25': [{ isAvailable: true, udid: 'older' }],
      'iOS-26': [
        { isAvailable: false, udid: 'offline' },
        { isAvailable: true, udid: 'existing' },
      ],
    },
  );
  assert.equal(iosTestDestination(run), 'platform=iOS Simulator,id=existing');
  assert.deepEqual(calls, [['list', 'devices', 'available', '-j']]);
});

test('creates and boots a compatible iPhone on the newest available iOS runtime', () => {
  const { calls, run } = mockSimctl({
    runtimes: [
      { ...runtime, identifier: 'SimRuntime.iOS-26-9', version: '26.9' },
      { ...runtime, supportedDeviceTypes: [tablet, phone] },
      { ...runtime, identifier: 'SimRuntime.iOS-27', version: '27', isAvailable: false },
      { ...runtime, identifier: 'SimRuntime.tvOS-28', version: '28' },
    ],
  });
  assert.equal(iosTestDestination(run), 'platform=iOS Simulator,id=new-id');
  assert.deepEqual(calls, [
    ['list', 'devices', 'available', '-j'],
    ['list', '-j'],
    ['create', 'MediaSession Tests', phone.identifier, runtime.identifier],
    ['boot', 'new-id'],
  ]);
});

test('reports a missing iOS runtime before creating a device', () => {
  const { calls, run } = mockSimctl({ runtimes: [], devicetypes: [phone] });
  assert.throws(() => iosTestDestination(run), /No available iOS simulator runtime/);
  assert.equal(calls.length, 2);
});

test('reports missing compatible iPhone types before creating a device', () => {
  const { calls, run } = mockSimctl({
    runtimes: [runtime],
    devicetypes: [tablet, { ...phone, isAvailable: false }, { ...phone, minRuntimeVersionString: '27.0' }],
  });
  assert.throws(() => iosTestDestination(run), /No compatible iPhone device type for iOS 26.10/);
  assert.equal(calls.length, 2);
});

test('uses the installed device list when the runtime omits supported types', () => {
  const { run } = mockSimctl({
    runtimes: [runtime],
    devicetypes: [{ ...phone, minRuntimeVersionString: '26.10.0' }],
  });
  assert.equal(iosTestDestination(run), 'platform=iOS Simulator,id=new-id');
});

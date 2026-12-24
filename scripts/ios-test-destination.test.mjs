import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createSimctl, runTests, withIosTestDestination } from './ios-test-destination.mjs';

const newId = `new-id-${process.pid}`;
const newDestination = `platform=iOS Simulator,id=${newId}`;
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
    if (args[0] === 'create') return `${newId}\n`;
    if (['boot', 'shutdown', 'delete'].includes(args[0])) return '';
    throw new Error(`Unexpected simctl command: ${args}`);
  }
  return { calls, run };
}

test('reuses the first available iOS device without creating or booting', async () => {
  const { calls, run } = mockSimctl(
    {},
    {
      'watchOS-27': [{ isAvailable: true, udid: `watch-${process.pid}` }],
      'iOS-25': [{ isAvailable: true, udid: `older-${process.pid}` }],
      'iOS-26': [
        { isAvailable: true, name: 'MediaSession Tests (temporary) 123', udid: `busy-${process.pid}` },
        { isAvailable: false, udid: `offline-${process.pid}` },
        { isAvailable: true, udid: `existing-${process.pid}` },
      ],
    },
  );
  assert.equal(
    await withIosTestDestination((destination) => destination, run),
    `platform=iOS Simulator,id=existing-${process.pid}`,
  );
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
        assert.equal(await select(), newDestination);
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
      ['shutdown', newId],
      ['delete', newId],
    ],
  );
});

test('reservations cover other processes with a different TMPDIR', async () => {
  const udid = `shared-${process.pid}`;
  const devices = { 'iOS-26': [{ isAvailable: true, udid }] };
  const { run } = mockSimctl({}, devices);
  const check = `
    import assert from 'node:assert/strict';
    import { withIosTestDestination } from ${JSON.stringify(script.href)};
    await assert.rejects(withIosTestDestination(assert.fail, () => process.argv[1]), /No available iOS simulator runtime/);
  `;
  const dir = mkdtempSync(join(tmpdir(), 'media-session-lock-'));
  try {
    await withIosTestDestination(() => {
      execFileSync(process.execPath, ['--input-type=module', '-e', check, JSON.stringify({ devices })], {
        env: { ...process.env, TMPDIR: dir },
        timeout: 5000,
      });
    }, run);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
  const devices = { [old.identifier]: [{ isAvailable: true, udid: `too-old-${process.pid}` }] };
  const { run } = mockSimctl({ runtimes: [old, runtime], devicetypes: [phone] }, devices);
  assert.equal(await withIosTestDestination((destination) => destination, run), newDestination);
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
  assert.equal(await withIosTestDestination((destination) => destination, run), newDestination);
  assert.deepEqual(calls, [
    ['list', 'devices', 'available', '-j'],
    ['list', '-j'],
    ['create', 'MediaSession Tests (temporary) ' + process.pid, phone.identifier, runtime.identifier],
    ['boot', newId],
    ['shutdown', newId],
    ['delete', newId],
  ]);
});

test('falls back to the newest runtime with a compatible iPhone', async () => {
  const older = { ...runtime, identifier: 'SimRuntime.iOS-26-9', version: '26.9' };
  const { calls, run } = mockSimctl({
    runtimes: [{ ...runtime, identifier: 'SimRuntime.iOS-16', version: '16' }, runtime, older],
    devicetypes: [{ ...phone, maxRuntimeVersionString: '26.9' }],
  });
  assert.equal(await withIosTestDestination((destination) => destination, run), newDestination);
  assert.deepEqual(calls[2], [
    'create',
    'MediaSession Tests (temporary) ' + process.pid,
    phone.identifier,
    older.identifier,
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
  assert.equal(await withIosTestDestination((destination) => destination, run), newDestination);
});

for (const failure of ['timeout', 'empty output']) {
  test(`recovers only the newly created simulator on create failure (${failure})`, async () => {
    const name = 'MediaSession Tests (temporary) ' + process.pid;
    const old = { name, udid: `pre-existing-${process.pid}` };
    const devices = { [runtime.identifier]: [old, { name: name + '0', udid: `other-run-${process.pid}` }] };
    const { calls, run } = mockSimctl({ runtimes: [runtime], devicetypes: [phone], devices }, devices);
    const partial = (...args) => {
      if (args[0] !== 'create') return run(...args);
      assert.equal(args[1], name);
      devices[runtime.identifier].push({ name, udid: `partial-${process.pid}` });
      if (failure === 'timeout') throw Object.assign(new Error('create timed out'), { stdout: '' });
      return '  ';
    };
    await assert.rejects(
      withIosTestDestination(assert.fail, partial),
      failure === 'timeout' ? /create timed out/ : /no simulator UDID/,
    );
    assert.deepEqual(
      calls.filter(([cmd]) => cmd === 'delete'),
      [['delete', `partial-${process.pid}`]],
    );
  });
}

test('recovers a simulator that appears after the first post-cancellation listing', () => checkLateDevice(false));

test('deletes a late simulator after a transient recovery listing failure', () => checkLateDevice(true));

async function checkLateDevice(failFirstListing) {
  let firstListing = true;
  const name = 'MediaSession Tests (temporary) ' + process.pid;
  const old = { name, udid: 'pre-existing' };
  const devices = { [runtime.identifier]: [old, { name: name + '0', udid: 'other-run' }] };
  const { calls, run } = mockSimctl({ runtimes: [runtime], devicetypes: [phone], devices }, devices);
  const interruption = new AbortController();
  await assert.rejects(
    withIosTestDestination(
      assert.fail,
      (...args) => {
        if (args[0] === 'create') {
          interruption.abort();
          interruption.signal.throwIfAborted();
        }
        const output = run(...args);
        if (args.join(' ') === 'list devices -j' && firstListing) {
          firstListing = false;
          devices[runtime.identifier].push({ name, udid: newId });
          if (failFirstListing) throw new Error('inventory unavailable');
        }
        return output;
      },
      interruption.signal,
    ),
    (error) => error === interruption.signal.reason,
  );
  assert.deepEqual(calls.slice(2), [
    ['list', 'devices', '-j'],
    ['list', 'devices', '-j'],
    ['delete', newId],
  ]);
}

test('preserves the create error when deleting the recovered simulator fails', async (t) => {
  const devices = { [runtime.identifier]: [] };
  const { run } = mockSimctl({ runtimes: [runtime], devicetypes: [phone], devices }, devices);
  const createError = new Error('create timed out');
  const log = t.mock.method(console, 'error', () => {});
  await assert.rejects(
    withIosTestDestination(assert.fail, (...args) => {
      if (args[0] === 'create') {
        devices[runtime.identifier].push({ name: args[1], udid: newId });
        throw createError;
      }
      if (args[0] === 'delete') throw new Error('delete failed');
      return run(...args);
    }),
    (error) => error === createError,
  );
  assert.match(log.mock.calls[0].arguments.join(' '), /delete failed/);
});

test('reports the original create error and temporary name if recovery listing fails', async (t) => {
  const { run } = mockSimctl({ runtimes: [runtime], devicetypes: [phone] });
  const createError = new Error('create timed out');
  const log = t.mock.method(console, 'error', () => {});
  let listings = 0;
  await assert.rejects(
    withIosTestDestination(assert.fail, (...args) => {
      if (args[0] === 'create') throw createError;
      if (args.join(' ') === 'list devices -j') throw new Error(`list failed (${++listings})`);
      return run(...args);
    }),
    (error) => error === createError,
  );
  const message = log.mock.calls[0].arguments.join(' ');
  assert.ok(message.includes('MediaSession Tests (temporary) ' + process.pid));
  assert.ok(listings > 1);
  assert.ok(message.endsWith(`list failed (${listings})`));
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
  assert.deepEqual(calls.at(-1), ['delete', newId]);
});

const testCommand = `test -scheme CapgoCapacitorMediaSession -destination ${newDestination} -parallel-testing-enabled NO`;

function interruptedRun({ command, signal, stall = false, group = false }, afterCreate) {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-interrupt-'));
  try {
    writeFileSync(join(dir, 'xcodebuild'), '#!/bin/sh\necho "$PPID" > runner\necho "$@" >> commands\n', {
      mode: 0o700,
    });
    writeFileSync(
      join(dir, 'xcrun'),
      `#!/bin/sh
read -r runner < runner
echo "$2" >> commands
case "$*" in
  "simctl ${command} "*)
    kill -${signal} "${group ? '-' : ''}$runner"
    ${stall ? 'read -r line' : ''}
    ;;
  "simctl list devices -j")
    printf '{"devices":{"${runtime.identifier}":[{"name":"MediaSession Tests (temporary) %s","udid":"${newId}"}]}}' "$runner"
    ;;
  "simctl list "*) echo '${JSON.stringify({ devices: {}, runtimes: [runtime], devicetypes: [phone] })}' ;;
  "simctl create "*) echo ${newId} ;;
esac
if [ "$2" = delete ]; then echo "deleted $3" >> commands; fi
`,
      { mode: 0o700 },
    );
    const result = spawnSync(process.execPath, [fileURLToPath(script)], {
      cwd: dir,
      detached: group,
      env: { ...process.env, PATH: dir },
      encoding: 'utf8',
      timeout: 5000,
      killSignal: 'SIGKILL',
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /aborted/i);
    if (afterCreate.includes(testCommand)) assert.equal(result.stdout.trim(), newDestination);
    else assert.doesNotMatch(result.stdout, /platform=iOS Simulator/);
    assert.deepEqual(readFileSync(join(dir, 'commands'), 'utf8').trim().split('\n'), [
      '-scheme CapgoCapacitorMediaSession -destination generic/platform=iOS build',
      'list',
      'list',
      'create',
      ...afterCreate,
      'delete',
      `deleted ${newId}`,
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('SIGTERM during simulator boot cleans up without launching XCTest', () => {
  interruptedRun({ command: 'boot', signal: 'TERM' }, ['boot', 'shutdown']);
});

test('SIGTERM cancels a stalled boot and still shuts down and deletes the simulator', () => {
  // execFile keeps stdin open. Only cancellation or the test harness exiting can end this read.
  interruptedRun({ command: 'boot', signal: 'TERM', stall: true }, ['boot', 'shutdown']);
});

test('SIGTERM cancels a stalled create but allows recovery listing and deletion', () => {
  interruptedRun({ command: 'create', signal: 'TERM', stall: true }, ['list']);
});

test('SIGINT during shutdown fails the command after successful XCTest and cleanup', () => {
  interruptedRun({ command: 'shutdown', signal: 'INT' }, ['boot', testCommand, 'shutdown']);
});

test('SIGTERM during delete fails the command and lets deletion finish', () => {
  interruptedRun({ command: 'delete', signal: 'TERM' }, ['boot', testCommand, 'shutdown']);
});

test('SIGINT to the entire foreground process group lets deletion finish', () => {
  interruptedRun({ command: 'delete', signal: 'INT', group: true }, ['boot', testCommand, 'shutdown']);
});

test('bounds hung shutdown and deletes the simulator after the runner is SIGKILLed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-orphan-'));
  try {
    writeFileSync(join(dir, 'xcodebuild'), '#!/bin/sh\necho "$PPID" > runner\n', { mode: 0o700 });
    writeFileSync(
      join(dir, 'xcrun'),
      `#!/bin/sh
case "$2" in
  list) echo '${JSON.stringify({ devices: {}, runtimes: [runtime], devicetypes: [phone] })}' ;;
  create) echo ${newId} ;;
  shutdown)
    echo "$$" > shutdown
    read -r runner < runner
    kill -KILL "$runner"
    kill -STOP "$$"
    ;;
  delete) echo "deleted $3" >> commands ;;
esac
`,
      { mode: 0o700 },
    );
    // Record the real deadlines and shorten only the hung stand-in's timer.
    writeFileSync(
      join(dir, 'deadline.cjs'),
      `const children = require('node:child_process');
const log = line => require('node:fs').appendFileSync('commands', line + '\\n');
const spawn = children.spawn;
children.spawn = (file, args, options) => {
  const command = args[1];
  if (file !== 'xcrun' || !['shutdown', 'delete'].includes(command)) return spawn(file, args, options);
  log(command + ' ' + options.timeout + ' ' + options.killSignal);
  const child = spawn(file, args, command === 'shutdown' ? { ...options, timeout: 250 } : options);
  child.once('exit', (code, signal) => {
    if (command === 'shutdown') require('node:fs').rmSync('shutdown', { force: true });
    log(command + ' exited ' + (signal ?? code));
  });
  return child;
};
require('node:module').syncBuiltinESMExports();
`,
    );
    // The supervisor inherits stderr, so spawnSync sees EOF only after cleanup exits.
    const result = spawnSync(process.execPath, [fileURLToPath(script)], {
      cwd: dir,
      env: { ...process.env, PATH: dir, NODE_OPTIONS: '--require=./deadline.cjs' },
      encoding: 'utf8',
      timeout: 5000,
      killSignal: 'SIGKILL',
    });
    assert.ifError(result.error);
    assert.equal(result.signal, 'SIGKILL', result.stderr);
    assert.deepEqual(readFileSync(join(dir, 'commands'), 'utf8').trim().split('\n'), [
      'shutdown 600000 SIGKILL',
      'shutdown exited SIGKILL',
      'delete 600000 SIGKILL',
      `deleted ${newId}`,
      'delete exited 0',
    ]);
  } finally {
    // A broken runner may have left the stopped stand-in behind.
    try {
      process.kill(parseInt(readFileSync(join(dir, 'shutdown'), 'utf8'), 10), 'SIGKILL');
    } catch (error) {
      if (!['ENOENT', 'ESRCH'].includes(error.code)) throw error;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test('preserves the XCTest error and deletes the simulator when shutdown also fails', async (t) => {
  const { calls, run } = mockSimctl({ runtimes: [runtime], devicetypes: [phone] });
  const testError = new Error('XCTest failed');
  const log = t.mock.method(console, 'error', () => {});
  await assert.rejects(
    withIosTestDestination(
      () => {
        throw testError;
      },
      (...args) => {
        if (args[0] === 'shutdown') throw new Error('shutdown failed');
        return run(...args);
      },
    ),
    (error) => error === testError,
  );
  assert.match(log.mock.calls[0].arguments.join(' '), /shutdown failed/);
  assert.deepEqual(calls.at(-1), ['delete', newId]);
});

test('waits for XCTest and cleans up after a failed run', async () => {
  const { calls, run } = mockSimctl({ runtimes: [runtime], devicetypes: [phone] });
  await assert.rejects(
    withIosTestDestination(async () => {
      await Promise.resolve();
      assert.deepEqual(calls.at(-1), ['boot', newId]);
      throw new Error('test failed');
    }, run),
    /test failed/,
  );
  assert.deepEqual(calls.slice(-2), [
    ['shutdown', newId],
    ['delete', newId],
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
    ['shutdown', newId],
    ['delete', newId],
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
  assert.deepEqual(calls.at(-1), ['delete', newId]);
});

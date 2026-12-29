import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import {
  createSimctl,
  isEntryPoint,
  runTests,
  superviseCleanup,
  withIosTestDestination,
} from './ios-test-destination.mjs';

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

test('logs the temporary simulator name when recovery listings succeed without finding a match', async (t) => {
  const { calls, run } = mockSimctl({ runtimes: [runtime], devicetypes: [phone] });
  const createError = new Error('create timed out');
  const log = t.mock.method(console, 'error', () => {});
  let listings = 0;
  await assert.rejects(
    withIosTestDestination(assert.fail, (...args) => {
      if (args[0] === 'create') throw createError;
      if (args.join(' ') === 'list devices -j') {
        listings += 1;
        return JSON.stringify({ devices: { [runtime.identifier]: [] } });
      }
      return run(...args);
    }),
    (error) => error === createError,
  );
  assert.ok(listings > 1);
  assert.deepEqual(
    calls.filter(([cmd]) => cmd === 'delete'),
    [],
  );
  const message = log.mock.calls[0].arguments.join(' ');
  assert.ok(message.includes('MediaSession Tests (temporary) ' + process.pid));
  assert.match(message, /no matching temporary simulator/i);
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
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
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

test('runs verification when invoked through a symlink', () => {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-symlink-'));
  try {
    const linkPath = join(dir, 'verify-ios-link.mjs');
    symlinkSync(fileURLToPath(script), linkPath);
    const udid = `symlink-${process.pid}`;
    const destination = `platform=iOS Simulator,id=${udid}`;
    writeFileSync(join(dir, 'xcodebuild'), '#!/bin/sh\necho "$@" >> commands\n', { mode: 0o700 });
    writeFileSync(
      join(dir, 'xcrun'),
      `#!/bin/sh
echo '${JSON.stringify({ devices: { [runtime.identifier]: [{ isAvailable: true, udid }] } })}'
`,
      { mode: 0o700 },
    );
    const result = spawnSync(process.execPath, [linkPath], {
      cwd: dir,
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
      encoding: 'utf8',
      timeout: 5000,
      killSignal: 'SIGKILL',
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), destination);
    assert.deepEqual(readFileSync(join(dir, 'commands'), 'utf8').trim().split('\n'), [
      '-scheme CapgoCapacitorMediaSession -destination generic/platform=iOS build',
      `test -scheme CapgoCapacitorMediaSession -destination ${destination} -parallel-testing-enabled NO`,
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isEntryPoint compares realpaths when import.meta.main is unavailable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-entry-'));
  try {
    const linkPath = join(dir, 'entry-link.mjs');
    symlinkSync(fileURLToPath(script), linkPath);
    assert.equal(isEntryPoint(script.href, linkPath, null), true);
    assert.equal(isEntryPoint(script.href, fileURLToPath(import.meta.url), null), false);
    assert.equal(isEntryPoint(script.href, '{"devices":{}}', null), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('keeps a borrowed simulator reserved until an orphaned xcodebuild exits after parent SIGKILL', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-orphan-lock-'));
  const udid = `orphan-${process.pid}`;
  const devices = { [runtime.identifier]: [{ isAvailable: true, udid }] };
  let xctestPid;
  try {
    writeFileSync(
      join(dir, 'xcodebuild'),
      `#!/bin/sh
if [ "$1" = "test" ]; then
  echo "$$" > xctest
  read -r runner < runner
  kill -KILL "$runner"
  exec "${process.execPath}" -e "setInterval(() => {}, 1000)"
fi
echo "$PPID" > runner
`,
      { mode: 0o700 },
    );
    writeFileSync(join(dir, 'xcrun'), `#!/bin/sh\necho '${JSON.stringify({ devices })}'\n`, { mode: 0o700 });
    const runner = spawn(process.execPath, [fileURLToPath(script)], {
      cwd: dir,
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
      stdio: 'ignore',
    });
    const [code, signal] = await once(runner, 'exit');
    assert.equal(code, null);
    assert.equal(signal, 'SIGKILL');
    xctestPid = parseInt(readFileSync(join(dir, 'xctest'), 'utf8'), 10);
    assert.ok(Number.isInteger(xctestPid));

    const { run } = mockSimctl({ runtimes: [], devicetypes: [phone] }, devices);
    await assert.rejects(withIosTestDestination(assert.fail, run), /No available iOS simulator runtime/);

    process.kill(xctestPid, 'SIGKILL');
    const waitEnd = performance.now() + 2_000;
    let destination;
    while (performance.now() < waitEnd) {
      try {
        destination = await withIosTestDestination((value) => value, run);
        break;
      } catch (error) {
        if (!/No available iOS simulator runtime/.test(error.message)) throw error;
        await delay(20);
      }
    }
    assert.equal(destination, `platform=iOS Simulator,id=${udid}`);
  } finally {
    if (xctestPid) {
      try {
        process.kill(xctestPid, 'SIGKILL');
      } catch (error) {
        if (!['ESRCH', 'EPERM'].includes(error.code)) throw error;
      }
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

function writeDeadlinePreload(dir) {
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
}

function killSavedPid(path) {
  try {
    process.kill(parseInt(readFileSync(path, 'utf8'), 10), 'SIGKILL');
  } catch (error) {
    if (!['ENOENT', 'ESRCH', 'EPERM'].includes(error.code)) throw error;
  }
}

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
    writeDeadlinePreload(dir);
    // The supervisor inherits stderr, so spawnSync sees EOF only after cleanup exits.
    const result = spawnSync(process.execPath, [fileURLToPath(script)], {
      cwd: dir,
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, NODE_OPTIONS: '--require=./deadline.cjs' },
      encoding: 'utf8',
      timeout: 5000,
      killSignal: 'SIGKILL',
    });
    assert.ifError(result.error);
    assert.equal(result.signal, 'SIGKILL', result.stderr);
    assert.match(result.stderr, /Simulator cleanup failed:.*shutdown/);
    assert.match(result.stderr, new RegExp(`deleted temporary simulator ${newId}`));
    assert.deepEqual(readFileSync(join(dir, 'commands'), 'utf8').trim().split('\n'), [
      'shutdown 600000 SIGKILL',
      'shutdown exited SIGKILL',
      'delete 600000 SIGKILL',
      `deleted ${newId}`,
      'delete exited 0',
    ]);
  } finally {
    killSavedPid(join(dir, 'shutdown'));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('logs terminal deletion errors to stderr when deletion fails after parent detaches', () => {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-orphan-delete-fail-'));
  try {
    writeFileSync(join(dir, 'xcodebuild'), '#!/bin/sh\necho "$PPID" > runner\n', { mode: 0o700 });
    writeFileSync(
      join(dir, 'xcrun'),
      `#!/bin/sh
case "$2" in
  list) echo '${JSON.stringify({ devices: {}, runtimes: [runtime], devicetypes: [phone] })}' ;;
  create) echo ${newId} ;;
  shutdown)
    read -r runner < runner
    kill -KILL "$runner"
    ;;
  delete)
    echo "delete boom" >&2
    exit 1
    ;;
esac
`,
      { mode: 0o700 },
    );
    const result = spawnSync(process.execPath, [fileURLToPath(script)], {
      cwd: dir,
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
      encoding: 'utf8',
      timeout: 5000,
      killSignal: 'SIGKILL',
    });
    assert.ifError(result.error);
    assert.equal(result.signal, 'SIGKILL', result.stderr);
    assert.match(result.stderr, /Simulator cleanup failed:.*delete.*delete boom/);
    assert.doesNotMatch(result.stderr, /deleted temporary simulator/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('recovers cleanup when supervisor exits after started with a live cleanup grandchild', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-supervisor-crash-'));
  const grandchildFile = join(dir, 'grandchild');
  const log = t.mock.method(console, 'error', () => {});
  try {
    const crashScript = join(dir, 'crash-supervisor.mjs');
    writeFileSync(
      crashScript,
      `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
process.once('message', () => {
  process.send({ type: 'started' }, () => {
    const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      detached: false,
      stdio: ['ignore', 'ignore', 'ignore', 4],
    });
    grandchild.once('spawn', () => {
      writeFileSync(${JSON.stringify(grandchildFile)}, String(grandchild.pid));
      process.exit(1);
    });
  });
});
process.send({ type: 'ready' });
`,
    );
    const calls = [];
    const fallback = async (args) => {
      calls.push(args);
      return '';
    };
    const start = performance.now();
    const errors = await superviseCleanup(
      { udid: newId, shouldShutdown: true },
      { scriptUrl: crashScript, fallback, closeTimeout: 1_500 },
    );
    assert.deepEqual(errors, []);
    assert.ok(performance.now() - start < 5_000);
    assert.deepEqual(calls, [
      ['shutdown', newId],
      ['delete', newId],
    ]);
    assert.match(log.mock.calls[0].arguments.join(' '), /falling back to in-process cleanup/i);
  } finally {
    killSavedPid(grandchildFile);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('terminates supervisor group before fallback when waitTimeout expires before started', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-prestart-timeout-'));
  const grandchildFile = join(dir, 'grandchild');
  const log = t.mock.method(console, 'error', () => {});
  let spawned;
  try {
    const slowStartScript = join(dir, 'slow-start-supervisor.mjs');
    writeFileSync(
      slowStartScript,
      `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
process.once('message', () => {
  const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    detached: false,
    stdio: ['ignore', 'ignore', 'ignore', 4],
  });
  grandchild.once('spawn', () => {
    writeFileSync(${JSON.stringify(grandchildFile)}, String(grandchild.pid));
  });
  setInterval(() => {}, 1000);
});
process.send({ type: 'ready' });
`,
    );
    const { fork } = await import('node:child_process');
    const calls = [];
    const fallback = async (args) => {
      calls.push(args);
      return '';
    };
    const start = performance.now();
    const errors = await superviseCleanup(
      { udid: newId, shouldShutdown: true },
      {
        scriptUrl: slowStartScript,
        waitTimeout: 300,
        closeTimeout: 1_500,
        fallback,
        forkProcess: (...args) => {
          spawned = fork(...args);
          return spawned;
        },
      },
    );
    assert.deepEqual(errors, []);
    assert.ok(performance.now() - start < 5_000);
    assert.deepEqual(calls, [
      ['shutdown', newId],
      ['delete', newId],
    ]);
    const fallbackLog = log.mock.calls[0].arguments.join(' ');
    assert.match(fallbackLog, /timed out before starting cleanup/);
    assert.match(fallbackLog, /falling back to in-process cleanup/i);
  } finally {
    if (spawned?.pid) {
      try {
        process.kill(-spawned.pid, 'SIGKILL');
      } catch (error) {
        if (!['ESRCH', 'EPERM'].includes(error.code)) throw error;
      }
    }
    killSavedPid(grandchildFile);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bounds hung shutdown and still runs delete through the production cleanup path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-shutdown-timeout-'));
  try {
    writeFileSync(join(dir, 'xcodebuild'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
    writeFileSync(
      join(dir, 'xcrun'),
      `#!/bin/sh
case "$2" in
  list) echo '${JSON.stringify({ devices: {}, runtimes: [runtime], devicetypes: [phone] })}' ;;
  create) echo ${newId} ;;
  shutdown)
    echo "$$" > shutdown
    kill -STOP "$$"
    ;;
  delete) echo "deleted $3" >> commands ;;
esac
`,
      { mode: 0o700 },
    );
    writeDeadlinePreload(dir);
    const result = spawnSync(process.execPath, [fileURLToPath(script)], {
      cwd: dir,
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, NODE_OPTIONS: '--require=./deadline.cjs' },
      encoding: 'utf8',
      timeout: 5000,
      killSignal: 'SIGKILL',
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(readFileSync(join(dir, 'commands'), 'utf8').trim().split('\n'), [
      'shutdown 600000 SIGKILL',
      'shutdown exited SIGKILL',
      'delete 600000 SIGKILL',
      `deleted ${newId}`,
      'delete exited 0',
    ]);
  } finally {
    killSavedPid(join(dir, 'shutdown'));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('falls back to bounded in-process cleanup and preserves the original error when the supervisor file is missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-missing-supervisor-'));
  try {
    const copiedScript = join(dir, 'ios-test-destination.mjs');
    copyFileSync(fileURLToPath(script), copiedScript);
    writeFileSync(join(dir, 'xcodebuild'), '#!/bin/sh\nif [ "$1" = "test" ]; then exit 1; fi\nexit 0\n', {
      mode: 0o700,
    });
    writeFileSync(
      join(dir, 'xcrun'),
      `#!/bin/sh
case "$2" in
  list) echo '${JSON.stringify({ devices: {}, runtimes: [runtime], devicetypes: [phone] })}' ;;
  create) echo ${newId} ;;
  shutdown)
    echo "$$" > shutdown
    kill -STOP "$$"
    ;;
  delete) echo "deleted $3" >> commands ;;
esac
`,
      { mode: 0o700 },
    );
    writeDeadlinePreload(dir);
    const result = spawnSync(process.execPath, [copiedScript], {
      cwd: dir,
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, NODE_OPTIONS: '--require=./deadline.cjs' },
      encoding: 'utf8',
      timeout: 5000,
      killSignal: 'SIGKILL',
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /xcodebuild test failed \(1\)/);
    assert.doesNotMatch(result.stderr, /EPIPE/);
    assert.match(result.stderr, /falling back to in-process cleanup/i);
    assert.deepEqual(readFileSync(join(dir, 'commands'), 'utf8').trim().split('\n'), [
      'shutdown 600000 SIGKILL',
      'shutdown exited SIGKILL',
      'delete 600000 SIGKILL',
      `deleted ${newId}`,
      'delete exited 0',
    ]);
  } finally {
    killSavedPid(join(dir, 'shutdown'));
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const mode of ['callback', 'throw']) {
  test(`falls back to in-process cleanup when supervisor send fails (${mode})`, async (t) => {
    const log = t.mock.method(console, 'error', () => {});
    const calls = [];
    const fallback = async (args) => {
      calls.push(args);
      return '';
    };
    const forkProcess = () => {
      const child = new EventEmitter();
      child.connected = true;
      child.killed = false;
      child.disconnect = () => {
        child.connected = false;
      };
      child.kill = () => {
        child.killed = true;
      };
      child.unref = () => {};
      child.send = (_message, callback) => {
        const error = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
        if (mode === 'throw') throw error;
        queueMicrotask(() => callback(error));
      };
      queueMicrotask(() => {
        child.emit('spawn');
        child.emit('message', { type: 'ready' });
      });
      return child;
    };
    const errors = await superviseCleanup({ udid: newId, shouldShutdown: true }, { forkProcess, fallback });
    assert.deepEqual(errors, []);
    assert.deepEqual(calls, [
      ['shutdown', newId],
      ['delete', newId],
    ]);
    assert.match(log.mock.calls[0].arguments.join(' '), /falling back to in-process cleanup/i);
  });
}

test('supervisor disconnects IPC after sending result even with a disconnect listener preload', () => {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-disconnect-'));
  try {
    writeFileSync(join(dir, 'disconnect-listener.cjs'), "process.on('disconnect', () => {});\n");
    writeFileSync(join(dir, 'xcodebuild'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
    writeFileSync(
      join(dir, 'xcrun'),
      `#!/bin/sh
case "$2" in
  list) echo '${JSON.stringify({ devices: {}, runtimes: [runtime], devicetypes: [phone] })}' ;;
  create) echo ${newId} ;;
  delete) echo "deleted $3" >> commands ;;
esac
`,
      { mode: 0o700 },
    );
    const result = spawnSync(process.execPath, [fileURLToPath(script)], {
      cwd: dir,
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, NODE_OPTIONS: '--require=./disconnect-listener.cjs' },
      encoding: 'utf8',
      timeout: 5000,
      killSignal: 'SIGKILL',
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(join(dir, 'commands'), 'utf8').trim().split('\n'), [`deleted ${newId}`]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bounds waiting for a hung supervisor', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-hung-supervisor-'));
  let spawned;
  try {
    const hungScript = join(dir, 'hung-supervisor.mjs');
    writeFileSync(
      hungScript,
      `process.once('message', () => {
  process.send({ type: 'started' });
  setInterval(() => {}, 1000);
});
process.send({ type: 'ready' });
`,
    );
    const { fork } = await import('node:child_process');
    const start = performance.now();
    await assert.rejects(
      superviseCleanup(
        { udid: newId, shouldShutdown: true },
        {
          scriptUrl: hungScript,
          waitTimeout: 300,
          fallback: async () => assert.fail('must not run fallback after started'),
          forkProcess: (...args) => {
            spawned = fork(...args);
            return spawned;
          },
        },
      ),
      /Simulator cleanup process timed out/,
    );
    assert.ok(performance.now() - start < 5_000);
  } finally {
    if (spawned) {
      try {
        spawned.kill('SIGKILL');
      } catch (error) {
        if (!['ESRCH', 'EPERM'].includes(error.code)) throw error;
      }
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test('does not hang if a supervisor stays open after sending its result', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'media-session-linger-supervisor-'));
  let spawned;
  try {
    const lingerScript = join(dir, 'linger-supervisor.mjs');
    writeFileSync(
      lingerScript,
      `process.once('message', () => {
  process.send({ type: 'started' });
  process.send({ type: 'result', errors: [] }, () => {
    if (process.connected) process.disconnect();
  });
  setInterval(() => {}, 1000);
});
process.send({ type: 'ready' });
`,
    );
    const { fork } = await import('node:child_process');
    const start = performance.now();
    const errors = await superviseCleanup(
      { udid: newId, shouldShutdown: false },
      {
        scriptUrl: lingerScript,
        waitTimeout: 2_000,
        closeTimeout: 100,
        fallback: async () => assert.fail('must not run fallback after result'),
        forkProcess: (...args) => {
          spawned = fork(...args);
          return spawned;
        },
      },
    );
    assert.deepEqual(errors, []);
    assert.ok(performance.now() - start < 5_000);
  } finally {
    if (spawned && spawned.exitCode === null && spawned.signalCode === null) {
      try {
        spawned.kill('SIGKILL');
      } catch (error) {
        if (!['ESRCH', 'EPERM'].includes(error.code)) throw error;
      }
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

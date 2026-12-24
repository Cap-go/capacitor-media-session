import { execFile, execFileSync, fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const deadline = { timeout: 600_000, killSignal: 'SIGKILL' };
const scheme = 'CapgoCapacitorMediaSession';
const minimumIos = 16; // Package.swift
const executeFile = promisify(execFile);

export function createSimctl(execute = async (...args) => (await executeFile(...args)).stdout, signal) {
  return async (...args) =>
    (await execute('xcrun', ['simctl', ...args], { ...deadline, encoding: 'utf8', signal })).trim();
}

async function cleanupSimctl(args, timeout = deadline.timeout) {
  const child = spawn('xcrun', ['simctl', ...args], {
    ...deadline,
    timeout,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const [[code, signal], stdout, stderr] = await Promise.all([
    once(child, 'close'),
    text(child.stdout),
    text(child.stderr),
  ]);
  if (code !== 0) throw new Error(`xcrun simctl ${args.join(' ')} failed (${signal ?? code}): ${stderr.trim()}`);
  return stdout;
}

async function recoverDevice(cleanup, runtimeId, name, before) {
  // CoreSimulator can finish creation after the simctl client is cancelled.
  const end = performance.now() + 2_000;
  const interval = 100;
  let lastError;
  while (true) {
    const remaining = Math.ceil(end - performance.now());
    if (remaining <= 0) break;
    try {
      const { devices = {} } = JSON.parse(await cleanup(['list', 'devices', '-j'], remaining));
      const device = devices[runtimeId]?.find(
        (entry) => entry.name === name && !before[runtimeId]?.some((old) => old.udid === entry.udid),
      );
      if (device?.udid) return device.udid;
      lastError = undefined;
    } catch (error) {
      lastError = error;
    }
    if (performance.now() + interval >= end) break;
    await delay(interval);
  }
  if (lastError) throw lastError;
}

function compareVersions(left, right) {
  const normalize = (version) => version.replace(/(\.0)+$/, '');
  return normalize(left).localeCompare(normalize(right), 'en', { numeric: true });
}

const temporaryPrefix = 'MediaSession Tests (temporary) ';

async function reserveDevice(udid) {
  // CoreSimulator is shared by the user even when runners have different TMPDIRs.
  const mac = process.platform === 'darwin';
  const directory = join(mac ? '/private/tmp' : '/tmp', `capgo-media-session-${process.getuid()}`);
  try {
    mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const info = lstatSync(directory);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
    throw new Error(`Unsafe simulator lock directory: ${directory}`);
  }
  const path = join(directory, `${encodeURIComponent(udid)}.lock`);
  const fd = openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  // Lock the inherited descriptor without waiting. The kernel releases it even on SIGKILL.
  let reserved = false;
  try {
    const child = spawn(mac ? 'lockf' : 'flock', mac ? ['-s', '-t', '0', '3'] : ['-n', '3'], {
      ...deadline,
      stdio: ['ignore', 'ignore', 'inherit', fd],
    });
    const [code, signal] = await once(child, 'close');
    if (code === (mac ? 75 : 1)) return;
    if (code !== 0) throw new Error(`Simulator reservation failed (${signal ?? code})`);
    // A previous owner may have unlinked the file between open and lock.
    reserved = lstatSync(path, { throwIfNoEntry: false })?.ino === fstatSync(fd).ino;
    if (!reserved) return;
  } finally {
    if (!reserved) closeSync(fd);
  }
  return () => {
    try {
      unlinkSync(path);
    } finally {
      closeSync(fd);
    }
  };
}

export async function withIosTestDestination(use, run, interruption) {
  const provision = run ?? createSimctl(undefined, interruption);
  const { devices = {} } = JSON.parse(await provision('list', 'devices', 'available', '-j'));
  interruption?.throwIfAborted();
  for (const key of Object.keys(devices).sort().reverse()) {
    const major = key.match(/(?:^|\.)iOS-(\d+)/)?.[1];
    if (!major || Number(major) < minimumIos) continue;
    for (const { name, isAvailable, udid } of devices[key]) {
      if (name?.startsWith(temporaryPrefix) || !isAvailable || typeof udid !== 'string' || !udid) continue;
      const release = await reserveDevice(udid);
      if (!release) continue;
      try {
        return await use(`platform=iOS Simulator,id=${udid}`);
      } finally {
        release();
      }
    }
  }

  const { runtimes = [], devicetypes = [], devices: before = {} } = JSON.parse(await provision('list', '-j'));
  interruption?.throwIfAborted();
  const { runtime, phone } = selectPhone(runtimes, devicetypes);
  const name = temporaryPrefix + process.pid;
  const errors = [];
  let udid;
  let booted = false;
  let result;
  try {
    udid = (await provision('create', name, phone.identifier, runtime.identifier)).trim();
    if (!udid) throw new Error('simctl create returned no simulator UDID.');
    interruption?.throwIfAborted();
    await provision('boot', udid);
    booted = true;
    result = await use(`platform=iOS Simulator,id=${udid}`);
  } catch (error) {
    errors.push(error);
  }

  // An interrupted boot may have started the device before xcrun was killed.
  const device = udid
    ? { udid, shouldShutdown: booted || interruption?.aborted }
    : { runtimeId: runtime.identifier, name, before };
  try {
    errors.push(...(run ? await cleanupDevice(device, (args) => run(...args)) : await superviseCleanup(device)));
  } catch (error) {
    errors.push(error);
  }
  for (const error of errors.slice(1)) console.error(`Simulator cleanup failed: ${error.message}`);
  if (errors.length) throw errors[0];
  return result;
}

async function superviseCleanup(device) {
  // Keep the command timers and the subsequent delete alive even if the runner is killed.
  const child = fork(new URL('./ios-simulator-cleanup.mjs', import.meta.url), {
    detached: true,
    execArgv: [],
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  let errors;
  child.once('message', (result) => {
    errors = result;
  });
  const closed = once(child, 'close');
  child.send(device);
  const [code, signal] = await closed;
  if (code !== 0 || !errors) throw new Error(`Simulator cleanup process failed (${signal ?? code})`);
  return errors;
}

export async function cleanupDevice({ udid, shouldShutdown, runtimeId, name, before }, cleanup = cleanupSimctl) {
  const errors = [];
  if (!udid) {
    try {
      udid = await recoverDevice(cleanup, runtimeId, name, before);
    } catch (error) {
      console.error(`Could not locate "${name}" for cleanup: ${error.message}`);
    }
  }
  if (udid) {
    for (const command of shouldShutdown ? ['shutdown', 'delete'] : ['delete']) {
      try {
        await cleanup([command, udid]);
      } catch (error) {
        errors.push(error);
      }
    }
  }
  return errors;
}

function selectPhone(runtimes, devicetypes) {
  const eligible = runtimes
    .filter(
      (entry) => entry.isAvailable && entry.identifier.includes('.iOS-') && parseInt(entry.version, 10) >= minimumIos,
    )
    .sort((a, b) => compareVersions(b.version, a.version));
  if (!eligible.length) {
    throw new Error(`No available iOS simulator runtime. Install iOS ${minimumIos} or later in Xcode.`);
  }

  for (const runtime of eligible) {
    const phone = (runtime.supportedDeviceTypes ?? devicetypes).find(
      (type) =>
        type.identifier.includes('.iPhone-') &&
        type.isAvailable !== false &&
        (!type.minRuntimeVersionString || compareVersions(type.minRuntimeVersionString, runtime.version) <= 0) &&
        (!type.maxRuntimeVersionString || compareVersions(type.maxRuntimeVersionString, runtime.version) >= 0),
    );
    if (phone) return { runtime, phone };
  }
  throw new Error(`No compatible iPhone device type for iOS ${eligible.map((entry) => entry.version).join(', ')}.`);
}

export async function runTests(destination, interruption, launch = spawn) {
  interruption.throwIfAborted();
  console.log(destination);
  return new Promise((resolve, reject) => {
    const child = launch(
      'xcodebuild',
      ['test', '-scheme', scheme, '-destination', destination, '-parallel-testing-enabled', 'NO'],
      { ...deadline, stdio: 'inherit' },
    );
    const stop = () => child.kill('SIGTERM');
    interruption.addEventListener('abort', stop);
    child.once('error', reject);
    child.once('close', (code, signal) => {
      interruption.removeEventListener('abort', stop);
      if (code === 0) resolve();
      else reject(new Error(`xcodebuild test failed (${signal ?? code})`));
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  execFileSync('xcodebuild', ['-scheme', scheme, '-destination', 'generic/platform=iOS', 'build'], {
    ...deadline,
    stdio: 'inherit',
  });
  const interruption = new AbortController();
  const stop = () => interruption.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    await withIosTestDestination(
      (destination) => runTests(destination, interruption.signal),
      undefined,
      interruption.signal,
    );
    interruption.signal.throwIfAborted();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

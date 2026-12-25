import { execFile, execFileSync, fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, realpathSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const deadline = { timeout: 600_000, killSignal: 'SIGKILL' };
const scheme = 'CapgoCapacitorMediaSession';
const minimumIos = 16; // Package.swift
const executeFile = promisify(execFile);

export function isEntryPoint(moduleUrl = import.meta.url, entryPath = process.argv[1], metaMain = import.meta.main) {
  if (typeof metaMain === 'boolean') return metaMain;
  if (!entryPath) return false;
  try {
    return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(entryPath);
  } catch {
    return moduleUrl === pathToFileURL(entryPath).href;
  }
}

export function createSimctl(execute = async (...args) => (await executeFile(...args)).stdout, signal) {
  return async (...args) =>
    (await execute('xcrun', ['simctl', ...args], { ...deadline, encoding: 'utf8', signal })).trim();
}

export async function cleanupSimctl(args, timeout = deadline.timeout, { detached = true, guardFd } = {}) {
  // execFile doesn't forward detached. Keep cleanup outside the terminal's process group.
  const stdio = guardFd === undefined ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe', guardFd];
  const child = spawn('xcrun', ['simctl', ...args], {
    ...deadline,
    timeout,
    detached,
    stdio,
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
    const pathInfo = lstatSync(path, { throwIfNoEntry: false });
    const fdInfo = fstatSync(fd);
    reserved = pathInfo?.dev === fdInfo.dev && pathInfo?.ino === fdInfo.ino;
    if (!reserved) return;
  } finally {
    if (!reserved) closeSync(fd);
  }
  return {
    fd,
    release() {
      try {
        unlinkSync(path);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      } finally {
        closeSync(fd);
      }
    },
  };
}

function disconnectChild(child) {
  try {
    if (child.connected && typeof child.disconnect === 'function') child.disconnect();
  } catch {
    // Ignore IPC teardown errors if the child is already exiting.
  }
}

function destroyGuard(child) {
  try {
    child.stdio?.[4]?.destroy?.();
  } catch {
    // Ignore stream teardown errors on mock or already-closed children.
  }
}

function terminateChild(child) {
  const hasRealPid = typeof child.pid === 'number' && child.pid > 0;
  if (hasRealPid) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // Process group may already be gone or child is not a process group leader.
    }
  } else {
    disconnectChild(child);
  }
  try {
    if (typeof child.kill === 'function') child.kill('SIGKILL');
  } catch {
    // Ignore errors when the child already exited or failed to spawn.
  }
  try {
    child.unref?.();
  } catch {
    // Ignore unref failures on mock children.
  }
}

export async function superviseCleanup(
  device,
  {
    scriptUrl = new URL('./ios-simulator-cleanup.mjs', import.meta.url),
    forkProcess = fork,
    fallback = cleanupSimctl,
    startupTimeout = 10_000,
    waitTimeout = deadline.timeout,
    closeTimeout = 5_000,
  } = {},
) {
  const runFallback = (reason) => {
    console.error(`Simulator cleanup supervisor unavailable (${reason}); falling back to in-process cleanup.`);
    return cleanupDevice(device, fallback);
  };

  let child;
  try {
    // Keep command timers and subsequent delete alive even if the runner is killed.
    // fd 4 is a lifetime pipe inherited only by supervisor cleanupSimctl grandchildren.
    child = forkProcess(scriptUrl, {
      detached: true,
      execArgv: [],
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'inherit', 'ipc', 'pipe'],
    });
  } catch (error) {
    return runFallback(error.message);
  }

  child.stdio?.[4]?.on?.('error', () => {});
  child.stdio?.[4]?.resume?.();
  const hasGuardPipe = Boolean(child.stdio?.[4]);

  let spawned = false;
  let ready = false;
  let started = false;
  let result;
  let exited = false;
  let exitCode;
  let exitSignal;
  let closed = false;
  let closeCode;
  let closeSignal;
  let disconnected = false;
  let lastError;
  const waiters = new Set();
  const notify = () => {
    for (const check of [...waiters]) check();
  };
  const waitUntil = (predicate, timeout) => {
    if (predicate()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const done = (value) => {
        clearTimeout(timer);
        waiters.delete(check);
        resolve(value);
      };
      const check = () => {
        if (predicate()) done(true);
      };
      const timer = setTimeout(() => done(predicate()), timeout);
      waiters.add(check);
    });
  };
  const terminateAndConfirmClosed = async (timeout) => {
    terminateChild(child);
    if (closed || !hasGuardPipe) {
      disconnectChild(child);
      return true;
    }
    const stopped = await waitUntil(() => closed, timeout);
    disconnectChild(child);
    return stopped;
  };

  const onSpawn = () => {
    spawned = true;
    notify();
  };
  const onMessage = (message) => {
    if (message?.type === 'ready') {
      ready = true;
    } else if (message?.type === 'started') {
      started = true;
    } else if (message?.type === 'result' && Array.isArray(message.errors)) {
      result = message.errors;
    }
    notify();
  };
  const onError = (error) => {
    lastError ??= error;
    notify();
  };
  const onDisconnect = () => {
    disconnected = true;
    notify();
  };
  const onExit = (code, signal) => {
    exited = true;
    exitCode = code;
    exitSignal = signal;
    notify();
  };
  const onClose = (code, signal) => {
    closed = true;
    closeCode = code;
    closeSignal = signal;
    notify();
  };
  const detachListeners = () => {
    child.off('spawn', onSpawn);
    child.off('message', onMessage);
    child.off('error', onError);
    child.off('disconnect', onDisconnect);
    child.off('exit', onExit);
    child.off('close', onClose);
    if (!closed) child.on('error', () => {});
  };

  child.on('spawn', onSpawn);
  child.on('message', onMessage);
  child.on('error', onError);
  child.on('disconnect', onDisconnect);
  child.once('exit', onExit);
  child.once('close', onClose);

  const readyLimit = Math.min(startupTimeout, deadline.timeout);
  const waitLimit = Math.min(waitTimeout, deadline.timeout);
  const closeLimit = Math.min(closeTimeout, deadline.timeout);
  const readyInTime = await waitUntil(
    () => (spawned && ready) || closed || disconnected || Boolean(lastError),
    readyLimit,
  );
  if (!readyInTime || !spawned || !ready || closed || disconnected || lastError) {
    const reason =
      lastError?.message ??
      (closed
        ? `exited before ready (${closeSignal ?? closeCode})`
        : disconnected
          ? 'IPC disconnected before ready'
          : 'timed out waiting for ready');
    terminateChild(child);
    destroyGuard(child);
    detachListeners();
    return runFallback(reason);
  }

  if (!child.connected) {
    terminateChild(child);
    destroyGuard(child);
    detachListeners();
    return runFallback('IPC disconnected before sending device');
  }

  let sendTimer;
  const sendError = await new Promise((resolve) => {
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(sendTimer);
      waiters.delete(watchAbort);
      resolve(error ?? undefined);
    };
    const watchAbort = () => {
      if (lastError) finish(lastError);
      else if (closed) finish(new Error(`exited during send (${closeSignal ?? closeCode})`));
      else if (disconnected) finish(new Error('IPC disconnected during send'));
    };
    sendTimer = setTimeout(() => finish(new Error('timed out sending device')), readyLimit);
    waiters.add(watchAbort);
    try {
      child.send(device, finish);
    } catch (error) {
      finish(error);
    }
  });
  if (sendError) {
    if (!started) {
      terminateChild(child);
      destroyGuard(child);
      detachListeners();
      return runFallback(sendError.message);
    }
    lastError ??= sendError;
  }

  const finishedInTime = await waitUntil(
    () => result !== undefined || exited || closed || Boolean(lastError),
    waitLimit,
  );
  if (!finishedInTime) {
    if (!started) {
      const stopped = await terminateAndConfirmClosed(closeLimit);
      destroyGuard(child);
      detachListeners();
      if (stopped) return runFallback('timed out before starting cleanup');
      throw new Error('Simulator cleanup process timed out');
    }
    disconnectChild(child);
    destroyGuard(child);
    try {
      child.unref?.();
    } catch {
      // Ignore unref failures on mock children.
    }
    detachListeners();
    throw new Error('Simulator cleanup process timed out');
  }
  if (result === undefined) {
    if (exited || closed || !started) {
      const stopped = await terminateAndConfirmClosed(closeLimit);
      destroyGuard(child);
      detachListeners();
      const status = exitSignal ?? exitCode ?? closeSignal ?? closeCode;
      const reason = lastError?.message ?? `exited without result (${status})`;
      if (stopped) return runFallback(reason);
      throw lastError ?? new Error(`Simulator cleanup process failed (${status})`);
    }
    disconnectChild(child);
    destroyGuard(child);
    try {
      child.unref?.();
    } catch {
      // Ignore unref failures on mock children.
    }
    detachListeners();
    throw lastError;
  }

  if (!closed) {
    const closedInTime = await waitUntil(() => closed, closeLimit);
    if (!closedInTime) terminateChild(child);
  }
  destroyGuard(child);
  detachListeners();
  if (closeCode === 0 || !closed) return result;
  return [...result, new Error(`Simulator cleanup process failed (${closeSignal ?? closeCode})`)];
}

export async function cleanupDevice(
  { udid, shouldShutdown, runtimeId, name, before },
  cleanup = cleanupSimctl,
  outcome = {},
) {
  const errors = [];
  if (!udid) {
    try {
      udid = await recoverDevice(cleanup, runtimeId, name, before);
      if (!udid) {
        console.error(
          `Could not locate "${name}" for cleanup: no matching temporary simulator appeared before recovery ended.`,
        );
      }
    } catch (error) {
      console.error(`Could not locate "${name}" for cleanup: ${error.message}`);
    }
  }
  outcome.udid = udid;
  outcome.deleted = false;
  if (udid) {
    for (const command of shouldShutdown ? ['shutdown', 'delete'] : ['delete']) {
      try {
        await cleanup([command, udid]);
        if (command === 'delete') outcome.deleted = true;
      } catch (error) {
        errors.push(error);
      }
    }
  }
  return errors;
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
      const reservation = await reserveDevice(udid);
      if (!reservation) continue;
      try {
        return await use(`platform=iOS Simulator,id=${udid}`, reservation.fd);
      } finally {
        reservation.release();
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
    ? { udid, shouldShutdown: Boolean(booted || interruption?.aborted) }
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

export async function runTests(destination, interruption, launch = spawn, reservationFd) {
  interruption.throwIfAborted();
  console.log(destination);
  const stdio = reservationFd === undefined ? 'inherit' : ['inherit', 'inherit', 'inherit', reservationFd];
  return new Promise((resolve, reject) => {
    const child = launch(
      'xcodebuild',
      ['test', '-scheme', scheme, '-destination', destination, '-parallel-testing-enabled', 'NO'],
      { ...deadline, stdio },
    );
    const stop = () => child.kill('SIGTERM');
    const cleanup = () => interruption.removeEventListener('abort', stop);
    interruption.addEventListener('abort', stop);
    child.once('error', (error) => {
      cleanup();
      reject(error);
    });
    child.once('close', (code, signal) => {
      cleanup();
      if (code === 0) resolve();
      else reject(new Error(`xcodebuild test failed (${signal ?? code})`));
    });
  });
}

if (isEntryPoint()) {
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
      (destination, reservationFd) => runTests(destination, interruption.signal, undefined, reservationFd),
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

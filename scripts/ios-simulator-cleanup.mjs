import { fstatSync } from 'node:fs';

import { cleanupDevice, cleanupSimctl } from './ios-test-destination.mjs';

let guardFd;
try {
  fstatSync(4);
  guardFd = 4;
} catch {
  guardFd = undefined;
}

function send(message) {
  return new Promise((resolve) => {
    if (!process.connected || typeof process.send !== 'function') {
      resolve(false);
      return;
    }
    try {
      process.send(message, (error) => resolve(!error));
    } catch {
      resolve(false);
    }
  });
}

function disconnect() {
  try {
    if (process.connected && typeof process.disconnect === 'function') process.disconnect();
  } catch {
    // Ignore IPC teardown errors when the parent is already gone.
  }
}

if (typeof process.send === 'function') {
  process.once('message', async (device) => {
    let errors = [];
    const outcome = { udid: device?.udid, deleted: false };
    try {
      await send({ type: 'started' });
      errors = await cleanupDevice(
        device,
        (args, timeout) => cleanupSimctl(args, timeout, { detached: false, guardFd }),
        outcome,
      );
      const sent = await send({ type: 'result', errors });
      if (!sent) {
        for (const error of errors) console.error(`Simulator cleanup failed: ${error.message}`);
        if (outcome.deleted) {
          console.error(`Simulator cleanup deleted temporary simulator ${outcome.udid} after parent detached.`);
        } else if (outcome.udid && !errors.length) {
          console.error(`Simulator cleanup finished without deleting ${outcome.udid} after parent detached.`);
        }
        if (errors.length) process.exitCode = 1;
      }
    } catch (error) {
      errors = [error];
      const sent = await send({ type: 'result', errors });
      if (!sent) {
        console.error(`Simulator cleanup failed: ${error.message}`);
        process.exitCode = 1;
      }
    } finally {
      disconnect();
    }
  });
  send({ type: 'ready' });
}

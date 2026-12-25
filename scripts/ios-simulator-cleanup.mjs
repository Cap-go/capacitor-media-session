import { cleanupDevice } from './ios-test-destination.mjs';

function send(message) {
  return new Promise((resolve) => {
    if (!process.connected || typeof process.send !== 'function') {
      resolve();
      return;
    }
    try {
      process.send(message, () => resolve());
    } catch {
      resolve();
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
    try {
      await send({ type: 'started' });
      const errors = await cleanupDevice(device);
      await send({ type: 'result', errors });
    } catch (error) {
      await send({ type: 'result', errors: [error] });
    } finally {
      disconnect();
    }
  });
  send({ type: 'ready' });
}

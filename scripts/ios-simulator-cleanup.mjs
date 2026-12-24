import { cleanupDevice } from './ios-test-destination.mjs';

process.once('message', async (device) => {
  const errors = await cleanupDevice(device);
  if (process.connected) process.send(errors);
});

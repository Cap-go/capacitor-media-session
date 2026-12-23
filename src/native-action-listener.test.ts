import { expect, mock, test } from 'bun:test';

import type { ActionDetails } from './definitions';
import { ensureNativeActionListenerWithDispatch } from './native-action-listener';

test('registration after native removeAllListeners restores exactly one delivery', async () => {
  const handlers = new Set<(event: ActionDetails) => void>();
  const native = {
    async addListener(_name: string, handler: (event: ActionDetails) => void) {
      handlers.add(handler);
      return {
        async remove() {
          handlers.delete(handler);
        },
      };
    },
    removeAllListeners() {
      handlers.clear();
    },
  };
  const dispatch = mock(() => undefined);
  const register = () => ensureNativeActionListenerWithDispatch(native, dispatch);
  await register();
  expect(handlers.size).toBe(1);
  native.removeAllListeners();
  await register();
  expect(handlers.size).toBe(1);
  await Promise.all([register(), register()]);
  expect(handlers.size).toBe(1);
  handlers.forEach((handler) => handler({ action: 'play' }));
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith({ action: 'play' });
});

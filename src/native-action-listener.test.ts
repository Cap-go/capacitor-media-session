import { expect, mock, test } from 'bun:test';

import type { ActionDetails } from './definitions';
import { ensureNativeActionListenerWithDispatch } from './native-action-listener';

function makeNativeListener() {
  const handlers = new Set<(event: ActionDetails) => void>();
  const native = {
    generation: 0,
    async getDiagnosticState() {
      return { actionListenerGeneration: this.generation };
    },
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
      this.generation++;
    },
  };
  return { native, handlers };
}

test('registration after native removeAllListeners restores exactly one delivery', async () => {
  const { native, handlers } = makeNativeListener();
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

test('a delayed play event survives pause registration', async () => {
  const { native, handlers } = makeNativeListener();
  const play = mock(() => undefined);
  const pause = mock(() => undefined);
  const actions = new Map<string, () => void>();
  const register = async (action: string, handler: () => void, duringRegistration?: () => void) => {
    await ensureNativeActionListenerWithDispatch(native, (event) => actions.get(event.action)?.());
    duringRegistration?.();
    actions.set(action, handler);
  };
  await register('play', play);
  const [delayed] = handlers;
  await register('pause', pause, () => delayed({ action: 'play' }));
  expect(play).toHaveBeenCalledTimes(1);
  expect(pause).not.toHaveBeenCalled();
  expect([...handlers]).toEqual([delayed]);
});

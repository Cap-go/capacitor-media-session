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

function makeNativeListener() {
  const handlers = new Set<(event: ActionDetails) => void>();
  const native = {
    async register() {
      return { listenerValid: handlers.size > 0 };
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
    },
  };
  return { native, handlers };
}

test('a delayed play event survives pause registration', async () => {
  const { native, handlers } = makeNativeListener();
  const play = mock(() => undefined);
  const pause = mock(() => undefined);
  const actions = new Map<string, () => void>();
  const register = async (action: string, handler: () => void, duringRegistration?: () => void) => {
    await ensureNativeActionListenerWithDispatch(native, (event) => actions.get(event.action)?.(), native.register);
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

test('a reset during registration replaces the stale listener and checks the replacement', async () => {
  const { native, handlers } = makeNativeListener();
  const dispatch = mock(() => undefined);
  await ensureNativeActionListenerWithDispatch(native, dispatch, native.register);
  const register = mock(native.register).mockImplementationOnce(() => {
    native.removeAllListeners();
    return native.register();
  });
  await ensureNativeActionListenerWithDispatch(native, dispatch, register);
  expect(register).toHaveBeenCalledTimes(2);
  expect(handlers.size).toBe(1);
  handlers.forEach((handler) => handler({ action: 'play' }));
  expect(dispatch).toHaveBeenCalledTimes(1);
});

test('a failed native registration after reset does not prevent the next delivery', async () => {
  const { native, handlers } = makeNativeListener();
  const dispatch = mock(() => undefined);
  await ensureNativeActionListenerWithDispatch(native, dispatch, native.register);
  native.removeAllListeners();
  const failure = new Error('registration failed');
  const register = mock(native.register).mockRejectedValueOnce(failure);
  await expect(ensureNativeActionListenerWithDispatch(native, dispatch, register)).rejects.toBe(failure);
  expect(register).toHaveBeenCalledTimes(1);
  expect(handlers.size).toBe(1);
  await ensureNativeActionListenerWithDispatch(native, dispatch, register);
  expect(handlers.size).toBe(1);
  handlers.forEach((handler) => handler({ action: 'play' }));
  expect(dispatch).toHaveBeenCalledTimes(1);
});

test('legacy registration with no result refreshes the listener without registering twice', async () => {
  const { native, handlers } = makeNativeListener();
  const dispatch = mock(() => undefined);
  const register = mock(async () => undefined);
  await ensureNativeActionListenerWithDispatch(native, dispatch, register);
  native.removeAllListeners();
  await ensureNativeActionListenerWithDispatch(native, dispatch, register);
  expect(register).toHaveBeenCalledTimes(2);
  expect(handlers.size).toBe(1);
  handlers.forEach((handler) => handler({ action: 'play' }));
  expect(dispatch).toHaveBeenCalledTimes(1);
});

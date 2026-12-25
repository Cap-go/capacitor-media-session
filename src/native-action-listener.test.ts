import { expect, mock, test } from 'bun:test';

import { ensureNativeActionListenerWithDispatch } from './native-action-listener';
import type { ActionDetails } from './test-support/bridge';

function makeNativeListener() {
  const handlers = new Set<(event: ActionDetails) => void>();
  const native = {
    register: mock(async () => undefined),
    removeAllListeners() {
      handlers.clear();
      globalThis.dispatchEvent(new Event('capgoMediaSessionListenersRemoved'));
    },
    addListener: mock(async (_name: string, handler: (event: ActionDetails) => void) => {
      handlers.add(handler);
      return {
        async remove() {
          handlers.delete(handler);
        },
      };
    }),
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

test('registration after native removeAllListeners restores exactly one delivery', async () => {
  const { native, handlers } = makeNativeListener();
  const dispatch = mock(() => undefined);
  const register = () => ensureNativeActionListenerWithDispatch(native, dispatch, native.register);
  await register();
  expect(handlers.size).toBe(1);
  native.removeAllListeners();
  await register();
  expect(handlers.size).toBe(1);
  await Promise.all([register(), register()]);
  expect(native.addListener).toHaveBeenCalledTimes(2);
  expect(handlers.size).toBe(1);
  handlers.forEach((handler) => handler({ action: 'play' }));
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith({ action: 'play' });
});

test('registration after native removeAllListeners restores exactly one delivery on the new bridge', async () => {
  const { native, handlers } = makeNativeListener();
  const dispatch = mock(() => undefined);
  await ensureNativeActionListenerWithDispatch(native, dispatch, native.register);
  expect(handlers.size).toBe(1);
  handlers.clear();

  const fresh = { ...native };
  const register = () => ensureNativeActionListenerWithDispatch(fresh, dispatch, fresh.register);
  await register();
  expect(handlers.size).toBe(1);
  await Promise.all([register(), register()]);
  expect(native.addListener).toHaveBeenCalledTimes(2);
  expect(handlers.size).toBe(1);
  handlers.forEach((handler) => handler({ action: 'play' }));
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith({ action: 'play' });
});

test('concurrent registrations share a single subscription', async () => {
  const { native, handlers } = makeNativeListener();
  const dispatch = mock(() => undefined);
  const register = () => ensureNativeActionListenerWithDispatch(native, dispatch, native.register);
  await Promise.all([register(), register()]);
  expect(native.addListener).toHaveBeenCalledTimes(1);
  expect(native.register).toHaveBeenCalledTimes(2);
  expect(handlers.size).toBe(1);
  handlers.forEach((handler) => handler({ action: 'play' }));
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith({ action: 'play' });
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
  const [listener] = handlers;
  await ensureNativeActionListenerWithDispatch(native, dispatch, register);
  expect(handlers.size).toBe(1);
  expect([...handlers]).toEqual([listener]);
  expect(native.addListener).toHaveBeenCalledTimes(2);
  handlers.forEach((handler) => handler({ action: 'play' }));
  expect(dispatch).toHaveBeenCalledTimes(1);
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

test('repeated resets reject the invalidated replacement without looping', async () => {
  const { native } = makeNativeListener();
  const register = mock(async () => native.removeAllListeners());
  await expect(ensureNativeActionListenerWithDispatch(native, () => undefined, register)).rejects.toThrow('reset');
  expect(register).toHaveBeenCalledTimes(2);
});

test('every reset that native reports during a registration allows another attempt', async () => {
  const { native, handlers } = makeNativeListener();
  const dispatch = mock(() => undefined);
  let installed = 0;
  let reset = 0;
  const add = native.addListener;
  native.addListener = mock((name, handler) => {
    installed = reset;
    return add(name, handler);
  });
  const register = mock(async (expected: number) => {
    // The second and third resets reach native while it handles a registration.
    if (reset < 3) {
      reset++;
      handlers.clear();
    }
    return { generation: Math.min(expected, installed), resetGeneration: reset };
  });
  const pending = ensureNativeActionListenerWithDispatch(native, dispatch, register);
  // The first one is signaled before the listener handle settles.
  reset = 1;
  handlers.clear();
  globalThis.dispatchEvent(Object.assign(new Event('capgoMediaSessionListenersRemoved'), { generation: 1 }));
  await pending;
  expect(register.mock.calls).toEqual([[1], [2], [3]]);
  expect(handlers.size).toBe(1);
  handlers.forEach((handler) => handler({ action: 'play' }));
  expect(dispatch).toHaveBeenCalledTimes(1);
});

test('five native resets release saved callbacks and stale generations leave the latest listener intact', async () => {
  const { native, handlers } = makeNativeListener();
  const dispatch = mock(() => undefined);
  const register = () => ensureNativeActionListenerWithDispatch(native, dispatch, native.register);
  const reset = (generation: number) =>
    globalThis.dispatchEvent(Object.assign(new Event('capgoMediaSessionListenersRemoved'), { generation }));
  await register();
  for (let i = 1; i <= 5; i++) {
    reset(i);
    await register();
  }
  expect(native.addListener).toHaveBeenCalledTimes(6);
  expect(handlers.size).toBe(1);
  reset(4);
  reset(5);
  await register();
  expect(native.addListener).toHaveBeenCalledTimes(6);
  handlers.forEach((handler) => handler({ action: 'play' }));
  expect(dispatch).toHaveBeenCalledTimes(1);
});

test('reset before addListener settles skips registration on the stale subscription', async () => {
  const { native, handlers } = makeNativeListener();
  const dispatch = mock(() => undefined);
  const pending = ensureNativeActionListenerWithDispatch(native, dispatch, native.register);
  native.removeAllListeners();
  await pending;
  expect(native.addListener).toHaveBeenCalledTimes(2);
  expect(native.register).toHaveBeenCalledTimes(1);
  handlers.forEach((handler) => handler({ action: 'play' }));
  expect(dispatch).toHaveBeenCalledTimes(1);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import type { ActionHandler } from '../definitions';

import { androidBridge } from './android-bridge';

const play = { action: 'play' } as const;

async function web() {
  const installed = new Map<string, ActionHandler>();
  Object.defineProperty(navigator, 'mediaSession', {
    value: {
      setActionHandler(action: string, handler: ActionHandler | null) {
        if (handler) installed.set(action, handler);
        else installed.delete(action);
      },
    },
  });
  const { MediaSession } = await import('../index');
  const handler = () => undefined;
  await Promise.all([
    MediaSession.setActionHandler(play, handler),
    MediaSession.setActionHandler({ action: 'pause' }, handler),
  ]);
  assert.deepEqual([...installed.keys()].sort(), ['pause', 'play']);
  await MediaSession.removeAllListeners();
  assert.equal(installed.size, 0);
  let deliveries = 0;
  await Promise.all([MediaSession.removeAllListeners(), MediaSession.setActionHandler(play, () => deliveries++)]);
  installed.get('play')?.(play);
  assert.equal(deliveries, 1);
  await Promise.all([MediaSession.setActionHandler(play, handler), MediaSession.removeAllListeners()]);
  assert.equal(installed.size, 0);
}

async function android() {
  const { ids, calls, context } = androidBridge();
  Object.assign(globalThis, { androidBridge: context.androidBridge, Capacitor: context.Capacitor });
  const { MediaSession } = await import('../index');
  const deliveries: number[] = [];
  const retired: ActionHandler[] = [];
  const tap = (id: string) => context.Capacitor.fromNative({ callbackId: id, success: true, save: true, data: play });
  for (let i = 0; i <= 5; i++) {
    await MediaSession.setActionHandler(play, () => deliveries.push(i));
    assert.deepEqual(
      [...context.callbacks.values()].map((entry) => entry.methodName),
      ['addListener', 'setActionHandler'],
    );
    assert.equal(context.callbacks.size, 2);
    retired.forEach((callback) => callback(play));
    ids.forEach(tap);
    assert.deepEqual(
      deliveries,
      Array.from({ length: i + 1 }, (_, index) => index),
    );
    retired.push(context.callbacks.get(ids[i])!.callback);
  }
  await MediaSession.setActionHandler(play, null);
  assert.equal(ids.at(-1), '-1');
  assert.equal(context.callbacks.size, 1);
  retired.forEach((callback) => callback(play));
  assert.equal(deliveries.length, 6);
  const same = () => deliveries.push(6);
  await MediaSession.setActionHandler(play, same);
  const [oldListener] = context.callbacks.values();
  assert.equal(oldListener.methodName, 'addListener');
  const saved = context.callbacks.get(ids.at(-1)!)!.callback;
  await MediaSession.removeAllListeners();
  assert.equal(ids.at(-1), '-1');
  assert.equal(context.callbacks.size, 0);
  saved(play);
  await MediaSession.setActionHandler(play, same);
  oldListener.callback(play);
  saved(play);
  ids.forEach(tap);
  assert.deepEqual(deliveries, [0, 1, 2, 3, 4, 5, 6]);
  await MediaSession.removeAllListeners();
  assert.equal(context.callbacks.size, 0);
  console.log(JSON.stringify(calls));
}

async function delayedReset(ios: boolean) {
  const listeners: ActionHandler[] = [];
  let generation = 0;
  let installed = 0;
  let deliveries = 0;
  const expected: number[] = [];
  const signal = (value: number) =>
    globalThis.dispatchEvent(Object.assign(new Event('capgoMediaSessionListenersRemoved'), { generation: value }));
  Object.assign(globalThis, ios ? { webkit: { messageHandlers: { bridge: {} } } } : { androidBridge: {} }, {
    Capacitor: {
      PluginHeaders: [
        {
          name: 'MediaSession',
          methods: [
            { name: 'addListener' },
            { name: 'removeListener' },
            { name: 'removeAllListeners', rtype: 'promise' },
            { name: ios ? 'setActionHandler' : 'setActionHandlerListener', rtype: 'promise' },
          ],
        },
      ],
      nativeCallback(_plugin: string, method: string, _options: object, callback: ActionHandler) {
        if (method === 'addListener') {
          installed = generation;
          listeners.push(callback);
        }
        return String(listeners.length);
      },
      async nativePromise(_plugin: string, method: string, options: { expectedGeneration: number }) {
        if (method === 'removeAllListeners') {
          if (ios) generation++;
          return;
        }
        expected.push(options.expectedGeneration);
        if (installed < generation) assert.equal(options.expectedGeneration, installed);
        return { generation: installed, resetGeneration: generation };
      },
    },
  });
  const { MediaSession } = await import('../index');
  const register = () => MediaSession.setActionHandler(play, () => deliveries++);
  await register();
  generation++; // Native teardown, with its signal held back.
  await MediaSession.removeAllListeners();
  await register();
  signal(1);
  listeners.forEach((handler) => handler(play));
  assert.equal(deliveries, 1);
  assert.equal(listeners.length, 2);
  signal(++generation);
  listeners.forEach((handler) => handler(play));
  assert.equal(deliveries, 1);

  await register();
  generation++; // Native-only reset clears the listener, but its event is still in flight.
  listeners.length = 0;
  await register();
  signal(generation);
  assert.equal(listeners.length, 1);
  listeners.forEach((handler) => handler(play));
  assert.equal(deliveries, 2);
  assert.deepEqual(expected.slice(-3), [generation - 1, generation - 1, generation]);
}

async function legacyIos(passthrough: boolean) {
  let listener = '';
  let pending = '';
  const active = new Set<string>();
  let deliveries = 0;
  const receive = (callbackId: string) =>
    context.Capacitor.fromNative({ callbackId, success: true, save: true, data: play });
  const context = {
    console,
    HTMLDocument: class {},
    Document: class {},
    window: { XMLHttpRequest: class {} },
    document: { addEventListener() {}, removeEventListener() {} },
    navigator: {},
    webkit: { messageHandlers: { bridge: { postMessage } } },
    Capacitor: {
      PluginHeaders: [
        {
          name: 'MediaSession',
          methods: [
            { name: 'addListener' },
            { name: 'removeListener' },
            { name: 'removeAllListeners', rtype: 'promise' },
            { name: 'setActionHandler', rtype: 'promise' },
          ],
        },
      ],
    } as any,
  };
  function postMessage({
    methodName,
    callbackId,
    options,
  }: {
    methodName: string;
    callbackId: string;
    options: { callbackId: string };
  }) {
    if (methodName === 'addListener') {
      listener = callbackId;
      active.add(listener);
    }
    if (methodName === 'removeListener') active.delete(options.callbackId);
    if (methodName === 'setActionHandler' || methodName === 'removeAllListeners') {
      if (pending) receive(pending);
      context.Capacitor.fromNative({ callbackId, success: true });
    }
  }
  const bridge = new URL(
    '../../node_modules/@capacitor/ios/Sources/Capacitor/assets/native-bridge.js',
    import.meta.url,
  );
  runInNewContext(readFileSync(bridge, 'utf8'), context);
  Object.assign(globalThis, { webkit: context.webkit, Capacitor: context.Capacitor });
  const { MediaSession } = await import('../index');
  const onPlay = () => deliveries++;
  if (passthrough) {
    const handle = await MediaSession.addListener('actionHandler', onPlay);
    receive(listener);
    await handle.remove();
    receive(listener);
  } else {
    await MediaSession.setActionHandler(play, onPlay);
    assert.ok(listener);
    pending = listener;
    await MediaSession.setActionHandler({ action: 'pause' }, () => assert.fail('wrong action'));
    assert.equal(deliveries, 1);
    assert.ok(active.has(pending));
    pending = '';
    await MediaSession.removeAllListeners();
  }
  assert.equal(deliveries, 1);
  assert.equal(active.size, 0);
}

const scenario = process.argv[2];
if (scenario.startsWith('ios-legacy')) await legacyIos(scenario.endsWith('passthrough'));
else if (scenario === 'web') await web();
else if (scenario === 'android') await android();
else await delayedReset(scenario === 'ios-reset');

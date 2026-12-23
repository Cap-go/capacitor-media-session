import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import type { ActionHandler } from '../definitions';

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
}

async function android() {
  const ids: string[] = [];
  const calls: object[] = [];
  const context = {
    console,
    HTMLDocument: class {},
    Document: class {},
    window: { XMLHttpRequest: class {} },
    document: { addEventListener() {}, removeEventListener() {} },
    navigator: {},
    androidBridge: {
      postMessage(json: string) {
        const { methodName, callbackId, options } = JSON.parse(json);
        calls.push({ methodName, callbackId, options });
        if (methodName === 'setActionHandler') ids.push(callbackId);
        if (methodName === 'removeAllListeners') context.Capacitor.fromNative({ callbackId, success: true });
      },
    },
    Capacitor: {
      PluginHeaders: [
        {
          name: 'MediaSession',
          methods: [
            { name: 'addListener' },
            { name: 'removeListener' },
            { name: 'removeAllListeners', rtype: 'promise' },
            { name: 'setActionHandler', rtype: 'callback' },
          ],
        },
      ],
    } as any,
    callbacks: new Map<string, { methodName: string; callback: ActionHandler }>(),
  };
  // Observe Capacitor's actual callback store without changing any registration or removal logic.
  const source = readFileSync(
    new URL('../../node_modules/@capacitor/android/capacitor/src/main/assets/native-bridge.js', import.meta.url),
    'utf8',
  );
  runInNewContext(source.replace('const callbacks = new Map();', 'const callbacks = globalThis.callbacks;'), context);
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
      async nativePromise(_plugin: string, method: string) {
        if (method === 'removeAllListeners') {
          if (ios) generation++;
          return;
        }
        return { generation: installed };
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
}

const scenario = process.argv[2];
if (scenario === 'web') await web();
else if (scenario === 'android') await android();
else await delayedReset(scenario === 'ios-reset');

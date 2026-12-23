import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import type { ActionHandler } from '../definitions';
import type * as Plugin from '../index';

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

async function android(direct: boolean) {
  const { ids, calls, context } = androidBridge();
  Object.assign(globalThis, { androidBridge: context.androidBridge, Capacitor: context.Capacitor });
  const { MediaSession } = await import('../index');
  const deliveries: number[] = [];
  const retired: ActionHandler[] = [];
  const tap = (id: string) => context.Capacitor.fromNative({ callbackId: id, success: true, save: true, data: play });
  if (direct) {
    await Promise.all([
      MediaSession.removeAllListeners(),
      MediaSession.addListener('actionHandler', () => deliveries.push(1)),
    ]);
    await MediaSession.setActionHandler(play, () => undefined);
    for (const [id, entry] of context.callbacks) if (entry.methodName === 'addListener') tap(id);
    assert.deepEqual(deliveries, [1]);
    await MediaSession.removeAllListeners();
    assert.equal(context.callbacks.size, 0);
    await Promise.all([
      MediaSession.setActionHandler(play, () => undefined),
      MediaSession.removeAllListeners(),
      MediaSession.setActionHandler({ action: 'pause' }, () => undefined),
    ]);
    assert.deepEqual(
      ids.slice(-3).map((id) => id === '-1'),
      [false, true, false],
    );
    assert.equal(context.callbacks.size, 2);
    await MediaSession.removeAllListeners();
    assert.equal(context.callbacks.size, 0);
    return;
  }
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

async function delayedReset(ios: boolean, during: boolean) {
  const active = new Map<string, ActionHandler>();
  let enabled = false;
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
      nativeCallback(_plugin: string, method: string, options: { callbackId: string }, callback: ActionHandler) {
        if (method === 'addListener') {
          installed = generation;
          listeners.push(callback);
          active.set(String(listeners.length), callback);
        } else if (method === 'removeListener') {
          active.delete(options.callbackId);
        }
        return String(listeners.length);
      },
      async nativePromise(_plugin: string, method: string, options: { expectedGeneration: number }) {
        if (method === 'removeAllListeners') {
          generation++;
          active.clear();
          enabled = false;
          return;
        }
        expected.push(options.expectedGeneration);
        if (installed < generation) assert.equal(options.expectedGeneration, installed);
        enabled = options.expectedGeneration === generation && installed === generation;
        const response = { generation: Math.min(options.expectedGeneration, installed), resetGeneration: generation };
        if (during && expected.length === 2) signal(1);
        return response;
      },
    },
  });
  const { MediaSession } = await import('../index');
  const register = () => MediaSession.setActionHandler(play, () => deliveries++);
  await register();
  generation++; // Native teardown, with its signal held back.
  await MediaSession.removeAllListeners();
  await register();
  if (!during) signal(1);
  assert.deepEqual(expected, [0, 0, 2]);
  assert.ok(enabled);
  assert.deepEqual([...active.values()], [listeners.at(-1)]);
  listeners.forEach((handler) => handler(play));
  assert.equal(deliveries, 1);
  // Include retired callbacks to check stale dispatch as well as native installation.
  assert.equal(listeners.length, 3);
  active.clear();
  signal(++generation);
  listeners.forEach((handler) => handler(play));
  assert.equal(deliveries, 1);

  await register();
  generation++; // Native-only reset clears the listener, but its event is still in flight.
  active.clear();
  listeners.length = 0;
  await register();
  signal(generation);
  assert.ok(enabled);
  assert.equal(listeners.length, 1);
  assert.deepEqual([...active.values()], listeners);
  listeners.forEach((handler) => handler(play));
  assert.equal(deliveries, 2);
  assert.deepEqual(expected.slice(-3), [generation - 1, generation - 1, generation]);
}

async function legacyIos(scenario: string) {
  const captured: string[] = [];
  let targets = 0;
  let listener = '';
  let pending = '';
  let beforeBulk: number | undefined;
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
    callbacks: new Map(),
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
      if (methodName === 'removeAllListeners') {
        beforeBulk = active.size;
        active.clear();
      }
      if (pending) receive(pending);
      context.Capacitor.fromNative({ callbackId, success: true });
      // Snapshot immediately after resolve, before the next addListener reaches native.
      if (methodName === 'setActionHandler' && ++targets === 2 && scenario.includes('same')) {
        for (let i = 0; i < targets; i++) captured.push(...active);
      }
    }
  }
  const bridge = new URL(
    '../../node_modules/@capacitor/ios/Sources/Capacitor/assets/native-bridge.js',
    import.meta.url,
  );
  const source = readFileSync(bridge, 'utf8');
  runInNewContext(source.replace('const callbacks = new Map();', 'const callbacks = globalThis.callbacks;'), context);
  Object.assign(globalThis, { webkit: context.webkit, Capacitor: context.Capacitor });
  const baseline = scenario.endsWith('main');
  const { MediaSession } = (baseline ? await import('./released') : await import('../index')) as typeof Plugin;
  const onPlay = () => deliveries++;
  const counts = (expected: number) => {
    assert.equal(active.size, expected);
    assert.equal(context.callbacks.size, expected);
  };
  if (scenario.includes('same')) {
    if (baseline) await MediaSession.addListener('actionHandler', onPlay);
    await MediaSession.setActionHandler(play, () => assert.fail('superseded handler'));
    const old = listener;
    await MediaSession.setActionHandler(play, onPlay);
    assert.deepEqual(captured, [old, old]);
    captured.forEach(receive);
    assert.equal(deliveries, 2);
    if (!baseline) {
      counts(2);
      for (let i = 0; i < 100; i++) {
        await MediaSession.setActionHandler(play, onPlay);
        counts(2);
        if (i % 2 === 0) {
          await MediaSession.setActionHandler(play, null);
          counts(0);
          await MediaSession.setActionHandler(play, onPlay);
          counts(1);
        }
      }
      active.forEach(receive);
      assert.equal(deliveries, 3);
      await MediaSession.setActionHandler({ action: 'pause' }, null);
      counts(1);
      await MediaSession.setActionHandler(play, null);
      counts(0);
    }
    await MediaSession.removeAllListeners();
    counts(0);
    return;
  }
  if (scenario.endsWith('direct')) {
    await Promise.all([MediaSession.removeAllListeners(), MediaSession.addListener('actionHandler', onPlay)]);
    await MediaSession.setActionHandler(play, () => undefined);
    active.forEach(receive);
    await MediaSession.removeAllListeners();
    counts(0);
  } else if (scenario.endsWith('passthrough')) {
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
    counts(2);
    await MediaSession.removeAllListeners();
    assert.equal(beforeBulk, 0);
  }
  assert.equal(deliveries, 1);
  assert.equal(active.size, 0);
}

const scenario = process.argv[2];
if (scenario.startsWith('ios-legacy')) await legacyIos(scenario);
else if (scenario === 'web') await web();
else if (scenario === 'android' || scenario === 'android-direct') await android(scenario === 'android-direct');
else await delayedReset(scenario.startsWith('ios'), scenario.endsWith('during'));

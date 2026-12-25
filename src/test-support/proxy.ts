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
    // Only the immediate predecessor stays, and only until the new ID gets its first message.
    const predecessors = i ? ['setActionHandler'] : [];
    assert.deepEqual(
      [...context.callbacks.values()].map((entry) => entry.methodName),
      ['addListener', ...predecessors, 'setActionHandler'],
    );
    retired.slice(0, -1).forEach((callback) => callback(play));
    ids.slice(0, -2).forEach(tap);
    assert.equal(deliveries.length, i);
    tap(ids[i]);
    assert.deepEqual(
      [...context.callbacks.values()].map((entry) => entry.methodName),
      ['addListener', 'setActionHandler'],
    );
    assert.equal(context.callbacks.size, 2);
    retired.forEach((callback) => callback(play));
    ids.slice(0, -1).forEach(tap);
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

// Old native handles calls after JS has moved on. Until then it taps the previous callback ID.
async function androidHandoff(baseline: boolean) {
  const queue: { callbackId: string; methodName: string }[] = [];
  let installed = '-1';
  const { calls, context } = androidBridge(
    (message) => queue.push(message),
    [{ name: 'getPluginVersion', rtype: 'promise' }],
  );
  Object.assign(globalThis, { androidBridge: context.androidBridge, Capacitor: context.Capacitor });
  const { MediaSession } = (baseline ? await import('./released') : await import('../index')) as typeof Plugin;
  const deliveries: string[] = [];
  const set = (name: string) => MediaSession.setActionHandler(play, () => deliveries.push(name));
  // Android runs plugin calls one at a time, in posting order.
  const processNative = async () => {
    for (const { methodName, callbackId } of queue.splice(0)) {
      if (methodName === 'setActionHandler') installed = callbackId;
      if (methodName === 'getPluginVersion') {
        context.Capacitor.fromNative({ callbackId, success: true, data: { version: 'old' } });
      }
    }
    // Let the promises of the answered calls settle.
    await new Promise((resolve) => setImmediate(resolve));
  };
  const tap = () => {
    if (installed === '-1') return;
    context.Capacitor.fromNative({ callbackId: installed, success: true, save: true, data: play });
  };
  const saved = () => [...context.callbacks.values()].filter((entry) => entry.methodName === 'setActionHandler').length;

  await set('A');
  await processNative();
  await set('B');
  tap();
  assert.deepEqual(deliveries, ['A']);
  await processNative();
  tap();
  tap();
  assert.deepEqual(deliveries, ['A', 'B', 'B']);
  // Two replacements are pending. Native still taps the ID from before both of them.
  await set('C');
  await set('D');
  tap();
  assert.deepEqual(deliveries.splice(0), ['A', 'B', 'B', 'B']);
  await processNative();
  tap();
  tap();
  assert.deepEqual(deliveries.splice(0), ['D', 'D']);
  if (baseline) return;
  assert.equal(saved(), 1);
  // Predecessors that delivered nothing are still released once native has moved past them.
  for (let i = 0; i < 50; i++) {
    await set('E');
    await processNative();
    assert.equal(saved(), 2);
  }
  // While native is blocked any earlier ID can still be tapped. It catches up in one go.
  for (let i = 0; i < 50; i++) await set('F');
  tap();
  assert.deepEqual(deliveries.splice(0), ['E']);
  await processNative();
  assert.equal(saved(), 2);
  tap();
  assert.deepEqual(deliveries.splice(0), ['F']);
  assert.equal(saved(), 1);
  // Removal and reset release every pending predecessor at once.
  for (let i = 0; i < 3; i++) await set('G');
  await MediaSession.setActionHandler(play, null);
  assert.equal(saved(), 0);
  tap(); // Native has not seen the replacements or the disable yet.
  assert.equal(deliveries.length, 0);
  await processNative();
  await set('H');
  await processNative();
  for (let i = 0; i < 3; i++) await set('I');
  assert.equal(saved(), 4);
  await MediaSession.removeAllListeners();
  assert.equal(saved(), 0);
  tap();
  await processNative();
  assert.equal(deliveries.length, 0);
  // Every ID that Capacitor stored was released exactly once.
  const used = (name: string) => calls.filter((call: any) => call.methodName === name) as any[];
  const ids = used('setActionHandler').map((call) => call.callbackId);
  assert.deepEqual(
    used('removeListener')
      .map((call) => call.options.callbackId)
      .filter((id) => ids.includes(id))
      .sort(),
    ids.filter((id) => id !== '-1').sort(),
  );
}

// One app that passes a handler and also listens to actionHandler itself.
async function bothApis(platform: string, js: string, native: string) {
  const ios = platform === 'ios';
  const updated = native === 'updated';
  const listeners = new Map<string, string>();
  let direct = '';
  let targets = 0;
  const reply = (callbackId: string, data?: object, save = false) =>
    context.Capacitor.fromNative({ callbackId, success: true, save, data });
  // Mirrors addListener, setActionHandlerListener and actionCallback in MediaSessionPlugin.java.
  const receive = ({ methodName, callbackId, options }: { methodName: string; callbackId: string; options: any }) => {
    if (methodName === 'addListener') listeners.set(callbackId, options.eventName);
    if (methodName === 'removeListener') listeners.delete(options.callbackId);
    if (methodName === 'setActionHandler' && !ios) direct = callbackId;
    if (methodName === 'setActionHandlerListener' || (methodName === 'setActionHandler' && ios)) {
      targets = updated ? 1 : targets + 1;
      reply(callbackId, updated ? { generation: 0, resetGeneration: 0 } : undefined);
    }
  };
  const { context } = androidBridge(
    receive,
    !ios && updated ? [{ name: 'setActionHandlerListener', rtype: 'promise' }] : [],
  );
  if (ios) {
    const { methods } = (context.Capacitor as any).PluginHeaders[0];
    methods.find((method: { name: string }) => method.name === 'setActionHandler').rtype = 'promise';
  }
  Object.assign(globalThis, { Capacitor: context.Capacitor });
  Object.assign(globalThis, ios ? { webkit: { messageHandlers: { bridge: {} } } } : { androidBridge: {} });
  const { MediaSession } = (js === 'main' ? await import('./released') : await import('../index')) as typeof Plugin;
  let handler = 0;
  let listener = 0;
  await MediaSession.addListener('actionHandler', () => listener++);
  await MediaSession.setActionHandler(play, () => handler++);
  if (direct) reply(direct, play, true);
  else {
    const events = [...listeners.values()];
    const event = !ios && events.includes('capgoActionHandler') ? 'capgoActionHandler' : 'actionHandler';
    for (let i = 0; i < targets; i++) for (const [id, name] of listeners) if (name === event) reply(id, play, true);
  }
  console.log(JSON.stringify({ handler, listener }));
}

// Presses the button right before native handles each call that public removal makes.
async function androidBulkRemoval() {
  const queue: { methodName: string; callbackId: string; options: any }[] = [];
  const listeners = new Map<string, string>();
  let enabled = false;
  let removing = false;
  let presses = 0;
  let handler = 0;
  let direct = 0;
  const reply = (callbackId: string, data?: object, save = false) =>
    context.Capacitor.fromNative({ callbackId, success: true, save, data });
  const receive = ({ methodName, callbackId, options }: (typeof queue)[number]) => {
    if (removing && enabled) {
      presses++;
      for (const [id, event] of listeners) if (event === 'capgoActionHandler') reply(id, play, true);
    }
    if (methodName === 'addListener') listeners.set(callbackId, options.eventName);
    // Native keeps the internal listener until its actions are cleared.
    if (methodName === 'removeListener' && !enabled) listeners.delete(options.callbackId);
    if (methodName === 'setActionHandlerListener') {
      enabled = options.enabled;
      reply(callbackId, { generation: 0, resetGeneration: 0 });
    }
    if (methodName === 'clearActionHandlers') {
      enabled = false;
      reply(callbackId);
    }
    if (methodName === 'removeAllListeners') {
      enabled = false;
      listeners.clear();
    }
  };
  const { context } = androidBridge(
    (message) => queue.push(message),
    [
      { name: 'setActionHandlerListener', rtype: 'promise' },
      { name: 'clearActionHandlers', rtype: 'promise' },
    ],
  );
  Object.assign(globalThis, { androidBridge: context.androidBridge, Capacitor: context.Capacitor });
  const { MediaSession } = await import('../index');
  // Native handles one call at a time, after JS has done everything it can without an answer.
  const run = async (work: Promise<unknown>) => {
    const settleJs = () => new Promise((resolve) => setImmediate(resolve));
    await settleJs();
    while (queue.length) {
      receive(queue.shift()!);
      await settleJs();
    }
    await work;
  };
  await run(MediaSession.addListener('actionHandler', () => direct++));
  await run(MediaSession.setActionHandler(play, () => handler++));
  removing = true;
  await run(MediaSession.removeAllListeners());
  assert.ok(presses > 0);
  assert.deepEqual({ handler, direct }, { handler: presses, direct: 0 });
  assert.equal(enabled, false);
  assert.equal(listeners.size, 0);
  assert.equal(context.callbacks.size, 0);
}

// The released Android binary: one handler per action, and no way to clear them. It handles calls on
// the plugin thread, in posting order. A press runs on the main thread, which JS messages also pass
// through. So a press that is still being sent when native handles calls that were already posted
// reaches JS before native can handle anything that JS posts after that.
async function oldAndroid(baseline: boolean) {
  const queue: { methodName: string; callbackId: string; options: any }[] = [];
  let handler = '-1';
  let handlerAtRemoval = '';
  const deliveries: string[] = [];
  const { context } = androidBridge(
    (message) => queue.push(message),
    [{ name: 'getPluginVersion', rtype: 'promise' }],
    false,
  );
  Object.assign(globalThis, { androidBridge: context.androidBridge, Capacitor: context.Capacitor });
  const { MediaSession } = (baseline ? await import('./released') : await import('../index')) as typeof Plugin;
  const set = (name: string) => MediaSession.setActionHandler(play, () => deliveries.push(name));
  const saved = () => [...context.callbacks.values()].filter((entry) => entry.methodName === 'setActionHandler').length;
  const settleJs = () => new Promise((resolve) => setImmediate(resolve));

  // Presses the button right before native handles call number pressAt. Returns whether it had a handler.
  async function run(pressAt = -1, slow = false) {
    let pressed = '-1';
    let sentAfter = Infinity;
    const send = () => {
      sentAfter = Infinity;
      if (pressed !== '-1')
        context.Capacitor.fromNative({ callbackId: pressed, success: true, save: true, data: play });
    };
    await settleJs();
    for (let handled = 0; queue.length; handled++) {
      if (handled === pressAt) {
        pressed = handler;
        if (slow) sentAfter = handled + queue.length;
        else send();
      }
      const { methodName, callbackId } = queue.shift()!;
      if (methodName === 'setActionHandler') handler = callbackId;
      if (methodName === 'removeAllListeners') handlerAtRemoval ||= handler;
      if (methodName === 'getPluginVersion' || methodName === 'removeAllListeners') {
        context.Capacitor.fromNative({ callbackId, success: true, data: {} });
      }
      await settleJs();
      if (handled + 1 === sentAfter) send();
    }
    return pressed !== '-1';
  }

  const actual: string[] = [];
  const expected: string[] = [];
  const check = (name: string, handlerName: string) => {
    actual.push(`${name}: ${deliveries.splice(0).join() || 'nobody'}`);
    expected.push(`${name}: ${handlerName}`);
  };
  for (const slow of [false, true]) {
    const kind = slow ? 'slow press' : 'press';
    let hadHandler = true;
    for (let pressAt = 0; hadHandler && pressAt < 6; pressAt++) {
      await set('A');
      await run();
      handlerAtRemoval = '';
      const removal = MediaSession.removeAllListeners();
      hadHandler = await run(pressAt, slow);
      await removal;
      // Like main, removal itself must find the handler still registered.
      actual.push(`handler at removal: ${handlerAtRemoval !== '-1'}`);
      expected.push('handler at removal: true');
      check(`${kind} before removal call ${pressAt}`, hadHandler ? 'A' : 'nobody');
      if (!baseline) assert.equal(saved(), 0);
    }
    await set('A');
    await run();
    await set('B');
    await set('C');
    await run(0, slow);
    check(`${kind} before two replacements`, 'A');
    await set('D');
    await run(0, slow);
    check(`${kind} before the next replacement`, 'C');
    const removal = MediaSession.removeAllListeners();
    await run();
    await removal;
  }
  assert.deepEqual(actual, expected);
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

// Native resets again while it handles each of the first registrations of one setActionHandler call.
async function repeatedResets(ios: boolean, resets: number, baseline: boolean) {
  let generation = 0;
  let installed = 0;
  let registrations = 0;
  let deliveries = 0;
  const listeners = new Set<string>();
  const { context } = androidBridge(
    ({ methodName, callbackId, options }) => {
      if (methodName === 'addListener') {
        installed = generation;
        listeners.add(callbackId);
      }
      if (methodName === 'removeListener') listeners.delete(options.callbackId);
      if (methodName !== 'setActionHandlerListener' && !(ios && methodName === 'setActionHandler')) return;
      if (registrations++ < resets) {
        generation++;
        listeners.clear();
      }
      const stamp = Math.min(options.expectedGeneration ?? generation, installed);
      const data = { generation: stamp, resetGeneration: generation };
      context.Capacitor.fromNative({ callbackId, success: true, data });
    },
    ios ? [] : [{ name: 'setActionHandlerListener', rtype: 'promise' }],
  );
  if (ios) {
    const { methods } = (context.Capacitor as any).PluginHeaders[0];
    methods.find((method: { name: string }) => method.name === 'setActionHandler').rtype = 'promise';
  }
  Object.assign(globalThis, { Capacitor: context.Capacitor });
  Object.assign(globalThis, ios ? { webkit: { messageHandlers: { bridge: {} } } } : { androidBridge: {} });
  const { MediaSession } = (baseline ? await import('./released') : await import('../index')) as typeof Plugin;
  await MediaSession.setActionHandler(play, () => deliveries++);
  if (baseline) return;
  assert.equal(registrations, resets + 1);
  assert.equal(listeners.size, 1);
  for (const callbackId of listeners)
    context.Capacitor.fromNative({ callbackId, success: true, save: true, data: play } as object);
  assert.equal(deliveries, 1);
}

// Capacitor 9 still puts a deprecated remove() on the promise that addListener returns.
async function promiseRemove(platform: string, baseline: boolean) {
  const listeners = new Set<string>();
  const { context } = androidBridge(({ methodName, callbackId, options }) => {
    if (methodName === 'addListener') listeners.add(callbackId);
    if (methodName === 'removeListener') listeners.delete(options.callbackId);
  });
  Object.assign(globalThis, { Capacitor: context.Capacitor });
  Object.assign(
    globalThis,
    platform === 'ios' ? { webkit: { messageHandlers: { bridge: {} } } } : { androidBridge: {} },
  );
  const warnings: string[] = [];
  console.warn = (message: string) => warnings.push(message);
  const { MediaSession } = (baseline ? await import('./released') : await import('../index')) as typeof Plugin;
  const pressed: string[] = [];
  const press = () => {
    for (const callbackId of listeners)
      context.Capacitor.fromNative({ callbackId, success: true, save: true, data: play } as object);
  };
  type Removable = ReturnType<typeof MediaSession.addListener> & { remove(): Promise<void> };
  const add = (name: string) => MediaSession.addListener('actionHandler', () => pressed.push(name)) as Removable;
  const attempt = async (name: string, remove: () => Promise<void>) => {
    const outcome = await Promise.resolve()
      .then(remove)
      .then(
        () => 'removed',
        (error) => String(error),
      );
    return `${name}: ${outcome}, ${listeners.size} still registered`;
  };
  const results: string[] = [];
  const kept = add('kept');
  await kept;
  press();
  results.push(await attempt('kept promise', () => kept.remove()));
  // Nothing has been posted to native yet at this point.
  const unsettled = add('unsettled');
  results.push(await attempt('unsettled promise', () => unsettled.remove()));
  const handle = await add('awaited');
  press();
  results.push(await attempt('awaited handle', () => handle.remove()));
  press();
  results.push(`presses: ${pressed}`, ...warnings);
  const warning = `Using addListener() without 'await' is deprecated.`;
  assert.deepEqual(results, [
    'kept promise: removed, 0 still registered',
    'unsettled promise: removed, 0 still registered',
    'awaited handle: removed, 0 still registered',
    'presses: kept,awaited',
    warning,
    warning,
  ]);
  assert.equal(context.callbacks.size, 0);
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
else if (scenario.startsWith('android-handoff')) await androidHandoff(scenario.endsWith('main'));
else if (scenario === 'android-bulk-removal') await androidBulkRemoval();
else if (scenario.startsWith('android-old')) await oldAndroid(scenario.endsWith('main'));
else if (scenario === 'promise-remove') await promiseRemove(process.argv[3], process.argv[4] === 'main');
else if (scenario === 'resets') {
  await repeatedResets(process.argv[3] === 'ios', Number(process.argv[4]), process.argv[5] === 'main');
} else if (scenario === 'both') await bothApis(process.argv[3], process.argv[4], process.argv[5]);
else await delayedReset(scenario.startsWith('ios'), scenario.endsWith('during'));

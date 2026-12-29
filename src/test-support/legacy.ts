import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';

import type { ActionHandler, ActionHandlerOptions, MediaSessionPlugin } from '../definitions';

import { androidBridge } from './android-bridge';

const play = { action: 'play' } as const;
const steps = ['register', 'replace', 'disable', 'enable', 'remove', 'resume', 'reset', 'registerAgain'];

async function bundle(entry: string) {
  const build = await Bun.build({ entrypoints: [entry], format: 'cjs', target: 'browser' });
  assert.ok(build.success);
  const source = await build.outputs[0].text();
  return (bridge: object) => {
    const module = { exports: {} as { MediaSession: MediaSessionPlugin } };
    runInNewContext(source, { ...bridge, module, exports: module.exports, console });
    return module.exports.MediaSession;
  };
}

type Load = Awaited<ReturnType<typeof bundle>>;
type ListenerPlugin = MediaSessionPlugin & { addListener(name: string, cb: ActionHandler): Promise<unknown> };

function iosBridge(
  nativeCallback: (plugin: string, method: string, options: { callbackId: string }, callback: ActionHandler) => string,
  nativePromise: (plugin: string, method: string, options: ActionHandlerOptions) => Promise<void>,
) {
  const methods = [
    { name: 'addListener' },
    { name: 'removeListener' },
    { name: 'removeAllListeners', rtype: 'promise' },
    { name: 'setActionHandler', rtype: 'promise' },
  ];
  return {
    webkit: { messageHandlers: { bridge: {} } },
    Capacitor: { PluginHeaders: [{ name: 'MediaSession', methods }], nativeCallback, nativePromise },
  };
}

async function ios(load: Load, observe = false) {
  const listeners = new Map<string, ActionHandler>();
  let id = 0;
  let targets = 0;
  let raw = 0;
  let events = 0;
  const reload = () => {
    listeners.clear();
    return load(
      iosBridge(
        (_plugin, method, options, callback) => {
          if (method === 'addListener') listeners.set(String(++id), callback);
          else listeners.delete(options.callbackId);
          return String(id);
        },
        async (_plugin, method, options) => {
          if (method === 'removeAllListeners') listeners.clear();
          else {
            assert.equal(method, 'setActionHandler');
            assert.equal(options.action, 'play');
            targets++; // Old Swift adds a target even for null. No reset signal or return data.
          }
        },
      ),
    );
  };
  let api = reload();
  const result = [];
  for (const step of [...steps, 'reload']) {
    if (step === 'reload') api = reload();
    if (step === 'remove') await api.removeAllListeners();
    else if (step === 'reset') listeners.clear();
    else {
      // The released proxy has no JS handler table. Measure both its literal callback
      // and the actionHandler event a consumer can subscribe to through that proxy.
      if (observe && !listeners.size) {
        await (api as ListenerPlugin).addListener('actionHandler', () => events++);
      }
      await api.setActionHandler(play, step === 'disable' ? null : () => raw++);
    }
    raw = events = 0;
    for (let i = 0; i < targets; i++) listeners.forEach((listener) => listener(play));
    result.push({ step, targets, raw, events });
  }
  return result;
}

type Handoff = {
  name: string;
  calls: (ActionHandlerOptions['action'] | 'press' | 'reset')[];
  pressAfter: number; // The setActionHandler call that native has just handled when the button is pressed.
  late?: boolean; // The press reaches JS after every call has finished, not right after that one.
  main: number;
};

const handoffs: Handoff[] = [
  { name: 'one replacement', calls: ['play', 'play'], pressAfter: 2, late: true, main: 2 },
  { name: 'two replacements', calls: ['play', 'play', 'play'], pressAfter: 2, late: true, main: 2 },
  { name: 'two after the press', calls: ['play', 'play', 'play'], pressAfter: 1, late: true, main: 1 },
  { name: 'five replacements', calls: Array(6).fill('play'), pressAfter: 2, late: true, main: 2 },
  { name: 'first press of a second action', calls: ['play', 'pause'], pressAfter: 2, main: 1 },
  { name: 'two after a silent reset', calls: ['play', 'reset', 'play', 'play'], pressAfter: 3, main: 3 },
  { name: 'one after a press and a silent reset', calls: ['play', 'press', 'reset', 'play'], pressAfter: 1, main: 1 },
];

// Native sends a press to the listener IDs installed when the button is pressed. It reaches JS
// later, where Capacitor drops the messages for IDs that JS has removed in the meantime.
async function iosHandoff(load: Load, { calls, pressAfter, late }: Handoff, direct: boolean) {
  const installed = new Set<string>();
  const callbacks = new Map<string, ActionHandler>();
  const targets: string[] = [];
  const pressed = calls.at(-1) as ActionHandlerOptions['action'];
  let id = 0;
  let deliveries = 0;
  let pending: string[] = [];
  const press = () => targets.filter((action) => action === pressed).flatMap(() => [...installed]);
  const arrive = () => {
    deliveries = 0;
    for (const callbackId of pending) callbacks.get(callbackId)?.({ action: pressed });
    return deliveries;
  };
  const api = load(
    iosBridge(
      (_plugin, method, options, callback) => {
        if (method === 'addListener') {
          installed.add(String(++id));
          callbacks.set(String(id), callback);
        } else {
          installed.delete(options.callbackId);
          callbacks.delete(options.callbackId);
        }
        return String(id);
      },
      async (_plugin, _method, { action }) => {
        targets.push(action);
        if (targets.length === pressAfter) pending = press();
      },
    ),
  ) as ListenerPlugin;
  let first = 0;
  for (const action of calls) {
    if (action === 'reset') {
      installed.clear();
      continue;
    }
    if (action === 'press') {
      pending = press();
      arrive();
      continue;
    }
    // Main only delivers to a listener that the app adds itself. The app adds it again after a reset.
    if (direct && !installed.size) {
      await api.addListener('actionHandler', (event) => {
        if (event.action === pressed) deliveries++;
      });
    }
    await api.setActionHandler({ action }, () => {
      if (!direct && action === pressed) deliveries++;
    });
    if (!late && targets.length === pressAfter) first = arrive();
  }
  if (late) first = arrive();
  pending = press();
  return { first, next: arrive(), targets: targets.filter((action) => action === pressed).length };
}

async function android(load: Load) {
  const { context, ids, calls } = androidBridge();
  const api = load({ androidBridge: context.androidBridge, Capacitor: context.Capacitor });
  const result = [];
  let deliveries = 0;
  for (const step of steps) {
    if (step === 'remove') await api.removeAllListeners();
    else if (step !== 'reset') await api.setActionHandler(play, step === 'disable' ? null : () => deliveries++);
    const callbackId = ids.at(-1)!;
    deliveries = 0;
    // LegacyReplayTest checks the ID that the original Java class actually resolves at each tap.
    if (callbackId !== '-1') context.Capacitor.fromNative({ callbackId, success: true, save: true, data: play });
    result.push({ step, calls: calls.splice(0), callbackId, deliveries });
  }
  return result;
}

function compare(actual: number, baseline: number) {
  assert.ok(actual <= baseline);
  if (baseline > 0) assert.ok(actual >= 1);
}

// The standalone replay points MAIN_ENTRY at git archive's exact origin/main src/index.ts.
// The pinned entry keeps this regression runnable in shallow CI checkouts.
const main = await bundle(process.env.MAIN_ENTRY ?? import.meta.dir + '/released.ts');
const head = await bundle(import.meta.dir + '/../index.ts');
const oldIos = await ios(main);
const observedIos = await ios(main, true);
const newIos = await ios(head);
assert.deepEqual(
  oldIos.map((row) => row.raw),
  Array(9).fill(0),
);
assert.deepEqual(
  observedIos.map((row) => row.events),
  [1, 2, 3, 4, 0, 5, 0, 6, 7],
);
for (const [i, row] of newIos.entries()) {
  assert.equal(row.targets, oldIos[i].targets);
  assert.equal(row.targets, observedIos[i].targets);
  compare(row.raw, row.step === 'disable' ? 0 : observedIos[i].events);
}
const iosHandoffs = [];
for (const handoff of handoffs) {
  iosHandoffs.push({
    name: handoff.name,
    main: await iosHandoff(main, handoff, true),
    head: await iosHandoff(head, handoff, false),
  });
}
assert.deepEqual(
  iosHandoffs.map((row) => [row.name, row.main.first]),
  handoffs.map((row) => [row.name, row.main]),
);
// The delayed press and the one after it are delivered exactly as often as on main.
assert.deepEqual(
  iosHandoffs.map((row) => ({ name: row.name, ...row.head })),
  iosHandoffs.map((row) => ({ name: row.name, ...row.main })),
);
const oldAndroid = await android(main);
const newAndroid = await android(head);
assert.deepEqual(
  oldAndroid.map((row) => row.deliveries),
  [1, 1, 0, 1, 1, 1, 1, 1],
);
for (const [i, row] of newAndroid.entries()) {
  // A stale legacy callback after explicit public removal is a bug, not an active delivery.
  compare(row.deliveries, row.step === 'remove' ? 0 : oldAndroid[i].deliveries);
}
console.log(JSON.stringify({ oldIos, observedIos, newIos, iosHandoffs, oldAndroid, newAndroid }));

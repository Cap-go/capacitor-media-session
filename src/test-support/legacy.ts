import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';

import type { ActionHandler, MediaSessionPlugin } from '../definitions';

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

async function ios(load: Load, observe = false) {
  const listeners = new Map<string, ActionHandler>();
  let id = 0;
  let targets = 0;
  let raw = 0;
  let events = 0;
  const reload = () => {
    listeners.clear();
    return load({
      webkit: { messageHandlers: { bridge: {} } },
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
        nativeCallback(_plugin: string, method: string, options: { callbackId: string }, callback: ActionHandler) {
          if (method === 'addListener') listeners.set(String(++id), callback);
          else listeners.delete(options.callbackId);
          return String(id);
        },
        async nativePromise(_plugin: string, method: string, options: typeof play) {
          if (method === 'removeAllListeners') listeners.clear();
          else {
            assert.equal(method, 'setActionHandler');
            assert.equal(options.action, 'play');
            targets++; // Old Swift adds a target even for null. No reset signal or return data.
          }
        },
      },
    });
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
        await (
          api as MediaSessionPlugin & { addListener(name: string, cb: ActionHandler): Promise<unknown> }
        ).addListener('actionHandler', () => events++);
      }
      await api.setActionHandler(play, step === 'disable' ? null : () => raw++);
    }
    raw = events = 0;
    for (let i = 0; i < targets; i++) listeners.forEach((listener) => listener(play));
    result.push({ step, targets, raw, events });
  }
  return result;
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
console.log(JSON.stringify({ oldIos, observedIos, newIos, oldAndroid, newAndroid }));

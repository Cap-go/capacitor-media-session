import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import type { ActionHandler } from '../definitions';

type Message = { methodName: string; callbackId: string; options: any };

export function androidBridge(
  native: (message: Message) => void = () => undefined,
  methods: { name: string; rtype?: string }[] = [],
  answerRemoval = true,
): {
  ids: string[];
  calls: object[];
  context: {
    androidBridge: { postMessage(json: string): void };
    Capacitor: { fromNative(message: object): void };
    callbacks: Map<string, { methodName: string; callback: ActionHandler }>;
  };
} {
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
        native({ methodName, callbackId, options });
        if (answerRemoval && methodName === 'removeAllListeners')
          context.Capacitor.fromNative({ callbackId, success: true });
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
            ...methods,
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
  return { ids, calls, context };
}

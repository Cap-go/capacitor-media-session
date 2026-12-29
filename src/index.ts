import { Capacitor, registerPlugin } from '@capacitor/core';

import { dispatchBridgeActionHandler } from './action-handler-bridge';
import { runListenerTurn } from './action-handler-state';
import type { LegacyRegister } from './android-legacy-action-callbacks';
import { legacyAndroidActions } from './android-legacy-action-callbacks';
import type { ActionHandler, ActionHandlerOptions, MediaSessionPlugin } from './definitions';
import { ensureNativeActionListenerWithDispatch, removeNativeActionListeners } from './native-action-listener';
import { commitBridgeActionHandlerAfterNative } from './set-action-handler-commit';
import type { MediaSessionWeb } from './web';

type Registration = { generation: number; resetGeneration?: number };
type NativeActionHandlerOptions = ActionHandlerOptions & { enabled: boolean; expectedGeneration: number };
type ListenerApi = {
  addListener(eventName: 'actionHandler', listenerFunc: ActionHandler): Promise<{ remove: () => Promise<void> }>;
  removeAllListeners(): Promise<void>;
};

type NativeMediaSessionPlugin = Omit<MediaSessionPlugin, 'setActionHandler' | 'removeAllListeners'> &
  ListenerApi & {
    setActionHandler(options: ActionHandlerOptions, handler: ActionHandler | null): Promise<void | Registration>;
    setActionHandlerListener(options: NativeActionHandlerOptions): Promise<Registration>;
    clearActionHandlers?(): Promise<void>;
  };

let web: Promise<MediaSessionWeb> | undefined;
const loadWeb = () => (web ??= import('./web').then((m) => new m.MediaSessionWeb()));
let iosWeb: Promise<NativeMediaSessionPlugin> | undefined;
const loadIosWeb = () =>
  (iosWeb ??= loadWeb().then((instance) => {
    let generation = 0;
    return {
      addListener: (eventName, listenerFunc) => instance.addListener(eventName, listenerFunc),
      setMetadata: (options) => instance.setMetadata(options),
      setPlaybackState: (options) => instance.setPlaybackState(options),
      setPositionState: (options) => instance.setPositionState(options),
      getPluginVersion: () => instance.getPluginVersion(),
      getDiagnosticState: () => instance.getDiagnosticState(),
      async setActionHandler(options, handler) {
        await instance.setActionHandler(options, handler);
        return { generation };
      },
      async setActionHandlerListener() {
        throw Object.assign(new Error('setActionHandlerListener is not implemented on web.'), {
          code: 'UNIMPLEMENTED',
        });
      },
      async removeAllListeners() {
        generation++;
        await instance.removeAllListeners();
      },
    };
  }));
const MediaSessionNative = registerPlugin<NativeMediaSessionPlugin>('MediaSession', {
  web: loadWeb,
  ios: loadIosWeb,
});
const android = legacyAndroidActions(MediaSessionNative.setActionHandler as LegacyRegister, () =>
  MediaSessionNative.getPluginVersion(),
);

const MediaSession: MediaSessionPlugin & ListenerApi = {
  addListener(event, listener) {
    const handle = runListenerTurn(() => MediaSessionNative.addListener(event, listener));
    // Capacitor 9 still puts a deprecated remove() on the promise itself. The queue returns its own
    // promise, so add it here as well.
    const remove = async () => {
      console.warn(`Using addListener() without 'await' is deprecated.`);
      await (await handle).remove();
    };
    return Object.assign(handle, { remove });
  },
  setMetadata: (options) => MediaSessionNative.setMetadata(options),
  setPlaybackState: (options) => MediaSessionNative.setPlaybackState(options),
  setPositionState: (options) => MediaSessionNative.setPositionState(options),
  getPluginVersion: () => MediaSessionNative.getPluginVersion(),
  getDiagnosticState: async () => MediaSessionNative.getDiagnosticState?.() ?? { orphanMediaButtonGuardCount: 0 },
  removeAllListeners() {
    const isAndroid = Capacitor.getPlatform() === 'android';
    return runListenerTurn(async () => {
      const removeListeners = () => removeNativeActionListeners(MediaSessionNative);
      if (!isAndroid) return removeListeners();
      // A press must reach its handler until native has cleared the action, so clear actions while
      // the listener is still installed. Older binaries do not have this method.
      await MediaSessionNative.clearActionHandlers?.().catch(() => undefined);
      await android.reset(removeListeners);
    });
  },
  async setActionHandler(options, handler) {
    const action = options.action;
    const nativeOptions = { ...options, enabled: handler != null };
    const platform = Capacitor.getPlatform();
    if (platform !== 'ios' && platform !== 'android') {
      return runListenerTurn(async () => {
        await MediaSessionNative.setActionHandler({ action }, handler);
      });
    }

    const register = async (expectedGeneration: number) => {
      const stamped = { ...nativeOptions, expectedGeneration };
      if (platform === 'android') {
        try {
          return await MediaSessionNative.setActionHandlerListener(stamped);
        } catch (error) {
          // A live update may run on a binary with only the callback method.
          const failure = error as { code?: string; message?: string };
          if (
            failure?.code !== 'UNIMPLEMENTED' &&
            failure?.message !== '"MediaSession.setActionHandlerListener()" is not implemented on android'
          ) {
            throw error;
          }
        }
        return android.set(nativeOptions, handler);
      }
      return MediaSessionNative.setActionHandler(stamped, handler);
    };
    const apply = () =>
      commitBridgeActionHandlerAfterNative(action, handler, () =>
        ensureNativeActionListenerWithDispatch(
          MediaSessionNative,
          dispatchBridgeActionHandler,
          register,
          platform === 'ios',
          nativeOptions,
        ),
      );
    return runListenerTurn(apply);
  },
};

export * from './definitions';
export { MediaSession };

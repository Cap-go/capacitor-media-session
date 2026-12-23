import { Capacitor, registerPlugin } from '@capacitor/core';

import { dispatchBridgeActionHandler } from './action-handler-bridge';
import { runAndroidActionTurn, runAndroidListenerReset } from './android-action-turn';
import type { LegacyRegister } from './android-legacy-action-callbacks';
import { legacyAndroidActions } from './android-legacy-action-callbacks';
import type { ActionHandler, ActionHandlerOptions, MediaSessionPlugin } from './definitions';
import { runIosSetActionHandlerTurn } from './ios-set-action-handler-turn';
import { ensureNativeActionListenerWithDispatch, removeNativeActionListeners } from './native-action-listener';
import { commitBridgeActionHandlerAfterNative } from './set-action-handler-commit';
import type { MediaSessionWeb } from './web';

type Registration = { generation: number; resetGeneration?: number };
type NativeActionHandlerOptions = ActionHandlerOptions & { enabled: boolean; expectedGeneration: number };
type ListenerApi = {
  addListener(eventName: 'actionHandler', listenerFunc: ActionHandler): Promise<{ remove: () => Promise<void> }>;
};

type NativeMediaSessionPlugin = Omit<MediaSessionPlugin, 'setActionHandler'> &
  ListenerApi & {
    setActionHandler(options: ActionHandlerOptions, handler: ActionHandler | null): Promise<void | Registration>;
    setActionHandlerListener(options: NativeActionHandlerOptions): Promise<Registration>;
  };

let web: Promise<MediaSessionWeb> | undefined;
const loadWeb = () => (web ??= import('./web').then((m) => new m.MediaSessionWeb()));
const MediaSessionNative = registerPlugin<NativeMediaSessionPlugin>('MediaSession', { web: loadWeb, ios: loadWeb });
const android = legacyAndroidActions(MediaSessionNative.setActionHandler as LegacyRegister);

const MediaSession: MediaSessionPlugin & ListenerApi = {
  addListener: (event, listener) => MediaSessionNative.addListener(event, listener),
  setMetadata: (options) => MediaSessionNative.setMetadata(options),
  setPlaybackState: (options) => MediaSessionNative.setPlaybackState(options),
  setPositionState: (options) => MediaSessionNative.setPositionState(options),
  getPluginVersion: () => MediaSessionNative.getPluginVersion(),
  getDiagnosticState: async () => MediaSessionNative.getDiagnosticState?.() ?? { orphanMediaButtonGuardCount: 0 },
  removeAllListeners() {
    const remove = () => removeNativeActionListeners(MediaSessionNative);
    if (Capacitor.getPlatform() !== 'android') return runIosSetActionHandlerTurn(remove);
    return runAndroidListenerReset(async () => {
      try {
        await android.reset();
      } finally {
        await remove();
      }
    });
  },
  async setActionHandler(options, handler) {
    const action = options.action;
    const nativeOptions = { ...options, enabled: handler != null };
    const platform = Capacitor.getPlatform();
    if (platform !== 'ios' && platform !== 'android') {
      return runIosSetActionHandlerTurn(async () => {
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
    return platform === 'android' ? runAndroidActionTurn(action, apply) : runIosSetActionHandlerTurn(apply);
  },
};

export * from './definitions';
export { MediaSession };

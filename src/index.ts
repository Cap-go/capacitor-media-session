import { Capacitor, registerPlugin } from '@capacitor/core';

import { dispatchBridgeActionHandler } from './action-handler-bridge';
import { actionHandlers } from './action-handler-state';
import { runAndroidActionTurn, runAndroidListenerReset } from './android-action-turn';
import type { LegacyRegister } from './android-legacy-action-callbacks';
import { legacyAndroidActions } from './android-legacy-action-callbacks';
import type {
  ActionDetails,
  ActionHandler,
  ActionHandlerOptions,
  MediaSessionAction,
  MediaSessionPlugin,
} from './definitions';
import { runIosSetActionHandlerTurn } from './ios-set-action-handler-turn';
import { ensureNativeActionListenerWithDispatch, removeNativeActionListeners } from './native-action-listener';
import { commitBridgeActionHandlerAfterNative } from './set-action-handler-commit';
import type { MediaSessionWeb } from './web';

type NativeActionHandlerOptions = ActionHandlerOptions & { enabled: boolean };

type NativeMediaSessionPlugin = Omit<MediaSessionPlugin, 'setActionHandler'> & {
  setActionHandler(
    options: ActionHandlerOptions,
    handler: ActionHandler | null,
  ): Promise<void | { generation: number }>;
  addListener(
    eventName: 'actionHandler',
    listenerFunc: (event: ActionDetails) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  setActionHandlerListener(options: NativeActionHandlerOptions): Promise<{ generation: number }>;
};

let web: Promise<MediaSessionWeb> | undefined;
const loadWeb = () => (web ??= import('./web').then((m) => new m.MediaSessionWeb()));
const MediaSessionNative = registerPlugin<NativeMediaSessionPlugin>('MediaSession', { web: loadWeb, ios: loadWeb });
const android = legacyAndroidActions(MediaSessionNative.setActionHandler as LegacyRegister);
// Targets installed by pre-generation iOS binaries survive listener removal.
const permanentTargets = new Set<MediaSessionAction>();

const MediaSession: MediaSessionPlugin = {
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
    const nativeOptions = { action, enabled: handler != null };
    const platform = Capacitor.getPlatform();
    if (platform !== 'ios' && platform !== 'android') {
      await MediaSessionNative.setActionHandler({ action }, handler);
      return;
    }

    const register = async () => {
      if (platform === 'android') {
        try {
          return await MediaSessionNative.setActionHandlerListener(nativeOptions);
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
      if (permanentTargets.has(action) || (!handler && !actionHandlers.has(action))) return;
      const result = await MediaSessionNative.setActionHandler(nativeOptions, handler);
      if (result?.generation === undefined) permanentTargets.add(action);
      return result;
    };
    const apply = () =>
      commitBridgeActionHandlerAfterNative(action, handler, () =>
        ensureNativeActionListenerWithDispatch(MediaSessionNative, dispatchBridgeActionHandler, register),
      );
    return platform === 'android' ? runAndroidActionTurn(action, apply) : runIosSetActionHandlerTurn(apply);
  },
};

export * from './definitions';
export { MediaSession };

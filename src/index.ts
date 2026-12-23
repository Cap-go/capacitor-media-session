import { Capacitor, registerPlugin } from '@capacitor/core';

import { dispatchBridgeActionHandler } from './action-handler-bridge';
import { runAndroidActionTurn, runAndroidListenerReset } from './android-action-turn';
import type { ActionDetails, ActionHandlerOptions, MediaSessionPlugin } from './definitions';
import { runIosSetActionHandlerTurn } from './ios-set-action-handler-turn';
import { ensureNativeActionListenerWithDispatch, removeNativeActionListeners } from './native-action-listener';
import { commitBridgeActionHandlerAfterNative } from './set-action-handler-commit';

type NativeActionHandlerOptions = ActionHandlerOptions & { enabled: boolean };

type NativeMediaSessionPlugin = MediaSessionPlugin & {
  addListener(
    eventName: 'actionHandler',
    listenerFunc: (event: ActionDetails) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  setActionHandlerListener(options: NativeActionHandlerOptions): Promise<void>;
};

const MediaSessionNative = registerPlugin<NativeMediaSessionPlugin>('MediaSession', {
  web: () => import('./web').then((m) => new m.MediaSessionWeb()),
  ios: () => import('./web').then((m) => new m.MediaSessionWeb()),
});

const MediaSession: MediaSessionPlugin = {
  setMetadata: (options) => MediaSessionNative.setMetadata(options),
  setPlaybackState: (options) => MediaSessionNative.setPlaybackState(options),
  setPositionState: (options) => MediaSessionNative.setPositionState(options),
  getPluginVersion: () => MediaSessionNative.getPluginVersion(),
  getDiagnosticState: async () => MediaSessionNative.getDiagnosticState?.() ?? { orphanMediaButtonGuardCount: 0 },
  removeAllListeners() {
    const remove = () => removeNativeActionListeners(MediaSessionNative);
    return Capacitor.getPlatform() === 'android' ? runAndroidListenerReset(remove) : runIosSetActionHandlerTurn(remove);
  },
  async setActionHandler(options, handler) {
    const action = options.action;
    const nativeOptions = { action, enabled: handler != null };
    const platform = Capacitor.getPlatform();
    if (platform !== 'ios' && platform !== 'android') {
      return MediaSessionNative.setActionHandler({ action }, handler);
    }

    const register = async () => {
      if (platform === 'android') {
        try {
          await MediaSessionNative.setActionHandlerListener(nativeOptions);
          return;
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
      }
      // iOS promise methods ignore the callback. Its web fallback and old Android binaries need it.
      await MediaSessionNative.setActionHandler(nativeOptions, handler);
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

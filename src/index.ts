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
    const platform = Capacitor.getPlatform();
    if (platform !== 'ios' && platform !== 'android') {
      return MediaSessionNative.setActionHandler(options, handler);
    }

    const nativeOptions = { ...options, enabled: handler != null };
    // Capacitor forwards only options to an iOS promise method. The web fallback needs the handler too.
    const register = () =>
      platform === 'android'
        ? MediaSessionNative.setActionHandlerListener(nativeOptions)
        : MediaSessionNative.setActionHandler(nativeOptions, handler);
    const apply = () =>
      commitBridgeActionHandlerAfterNative(options.action, handler, () =>
        ensureNativeActionListenerWithDispatch(MediaSessionNative, dispatchBridgeActionHandler, register),
      );
    return platform === 'android' ? runAndroidActionTurn(options.action, apply) : runIosSetActionHandlerTurn(apply);
  },
};

export * from './definitions';
export { MediaSession };

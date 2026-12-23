import { Capacitor, registerPlugin } from '@capacitor/core';

import { dispatchBridgeActionHandler, setBridgeActionHandler } from './action-handler-bridge';
import { androidUsesActionHandlerCallback, androidUsesActionHandlerListener } from './android-action-handler-mode';
import {
  forgetAndroidLegacyActionCallback,
  runAndroidLegacyActionTurn,
  trackAndroidLegacyActionCallbackFromRegistration,
} from './android-legacy-action-callbacks';
import type { ActionDetails, ActionHandler, ActionHandlerOptions, MediaSessionPlugin } from './definitions';
import { shouldRegisterLegacyIosNativeTarget } from './ios-legacy-action-handler';
import {
  nativeMediaSessionPluginIsLinked,
  nativeMediaSessionSupportsActionHandlerEnabled,
} from './native-media-session-capabilities';

type NativeActionHandlerOptions = ActionHandlerOptions & {
  enabled?: boolean;
};

type NativeMediaSessionPlugin = MediaSessionPlugin & {
  addListener(
    eventName: 'actionHandler',
    listenerFunc: (event: ActionDetails) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  setActionHandler(
    options: NativeActionHandlerOptions,
    handler?: ActionHandler | null,
  ): Promise<void> | { remove: () => void };
  setActionHandlerListener?(options: NativeActionHandlerOptions): Promise<void>;
};

const MediaSessionNative = registerPlugin<NativeMediaSessionPlugin>('MediaSession', {
  web: () => import('./web').then((m) => new m.MediaSessionWeb()),
  ios: () => import('./web').then((m) => new m.MediaSessionWeb()),
});

let nativeActionListenerRegistration: Promise<void> | undefined;

async function ensureNativeActionListener(): Promise<void> {
  const platform = Capacitor.getPlatform();
  if (platform !== 'ios' && platform !== 'android') {
    return;
  }
  if (!nativeActionListenerRegistration) {
    nativeActionListenerRegistration = MediaSessionNative.addListener('actionHandler', (event) => {
      dispatchBridgeActionHandler(event);
    }).then(() => undefined);
  }
  await nativeActionListenerRegistration;
}

async function readDiagnosticState() {
  return MediaSessionNative.getDiagnosticState?.() ?? { orphanMediaButtonGuardCount: 0 };
}

const MediaSession: MediaSessionPlugin = {
  setMetadata: (options) => MediaSessionNative.setMetadata(options),
  setPlaybackState: (options) => MediaSessionNative.setPlaybackState(options),
  setPositionState: (options) => MediaSessionNative.setPositionState(options),
  getPluginVersion: () => MediaSessionNative.getPluginVersion(),
  getDiagnosticState: () => readDiagnosticState(),
  async setActionHandler(options, handler) {
    const platform = Capacitor.getPlatform();
    const enabled = handler != null;

    if (platform === 'ios') {
      if (!nativeMediaSessionPluginIsLinked()) {
        await MediaSessionNative.setActionHandler(options, handler);
        return;
      }
      await ensureNativeActionListener();
      setBridgeActionHandler(options.action, handler);
      if (await nativeMediaSessionSupportsActionHandlerEnabled(readDiagnosticState)) {
        await MediaSessionNative.setActionHandler({ ...options, enabled });
        return;
      }
      if (shouldRegisterLegacyIosNativeTarget(options.action, enabled)) {
        await MediaSessionNative.setActionHandler({ action: options.action });
      }
      return;
    }

    if (platform === 'android') {
      if (androidUsesActionHandlerListener() && MediaSessionNative.setActionHandlerListener) {
        await ensureNativeActionListener();
        setBridgeActionHandler(options.action, handler);
        await MediaSessionNative.setActionHandlerListener({ ...options, enabled });
        return;
      }
      if (androidUsesActionHandlerCallback()) {
        await runAndroidLegacyActionTurn(options.action, async () => {
          if (enabled) {
            forgetAndroidLegacyActionCallback(options.action);
            await trackAndroidLegacyActionCallbackFromRegistration(
              options.action,
              MediaSessionNative.setActionHandler(options, handler),
            );
          } else {
            forgetAndroidLegacyActionCallback(options.action);
            await MediaSessionNative.setActionHandler({ ...options, enabled: false });
          }
        });
        return;
      }
      await ensureNativeActionListener();
      setBridgeActionHandler(options.action, handler);
      await MediaSessionNative.setActionHandler({ ...options, enabled });
      return;
    }

    await MediaSessionNative.setActionHandler(options, handler);
  },
};

export * from './definitions';
export { MediaSession };

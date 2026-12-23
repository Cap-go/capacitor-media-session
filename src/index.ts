import { Capacitor, registerPlugin } from '@capacitor/core';

import { dispatchBridgeActionHandler, setBridgeActionHandler } from './action-handler-bridge';
import { androidUsesActionHandlerCallback, androidUsesActionHandlerListener } from './android-action-handler-mode';
import {
  releaseAndroidLegacyActionCallback,
  runAndroidLegacyActionTurn,
  trackAndroidLegacyActionCallbackFromRegistration,
} from './android-legacy-action-callbacks';
import type { ActionDetails, ActionHandler, ActionHandlerOptions, MediaSessionPlugin } from './definitions';
import { applyIosLinkedLegacySetActionHandler } from './ios-linked-legacy-set-action-handler';
import { runIosSetActionHandlerTurn } from './ios-set-action-handler-turn';
import { ensureNativeActionListenerWithDispatch, type RegistrationResult } from './native-action-listener';
import {
  nativeMediaSessionPluginIsLinked,
  nativeMediaSessionSupportsActionHandlerEnabled,
} from './native-media-session-capabilities';
import { commitBridgeActionHandlerAfterNative } from './set-action-handler-commit';

type NativeActionHandlerOptions = ActionHandlerOptions & {
  enabled?: boolean;
};

type NativeMediaSessionPlugin = Omit<MediaSessionPlugin, 'setActionHandler'> & {
  addListener(
    eventName: 'actionHandler',
    listenerFunc: (event: ActionDetails) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  setActionHandler(options: NativeActionHandlerOptions): Promise<RegistrationResult>;
  setActionHandler(
    options: NativeActionHandlerOptions,
    handler?: ActionHandler | null,
  ): Promise<RegistrationResult> | { remove: () => void };
  setActionHandlerListener?(options: NativeActionHandlerOptions): Promise<RegistrationResult>;
};

const MediaSessionNative = registerPlugin<NativeMediaSessionPlugin>('MediaSession', {
  web: () => import('./web').then((m) => new m.MediaSessionWeb()),
  ios: () => import('./web').then((m) => new m.MediaSessionWeb()),
});

function ensureNativeActionListener(register?: () => Promise<RegistrationResult>): Promise<void> {
  return ensureNativeActionListenerWithDispatch(MediaSessionNative, dispatchBridgeActionHandler, register);
}

async function readDiagnosticState() {
  return MediaSessionNative.getDiagnosticState?.() ?? { orphanMediaButtonGuardCount: 0 };
}

async function nativeSetActionHandlerPromise(
  ...args: Parameters<NativeMediaSessionPlugin['setActionHandler']>
): Promise<void> {
  await Promise.resolve(MediaSessionNative.setActionHandler(...args));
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
    const register = () => MediaSessionNative.setActionHandler({ ...options, enabled });

    if (platform === 'ios') {
      return runIosSetActionHandlerTurn(async () => {
        if (!nativeMediaSessionPluginIsLinked()) {
          await commitBridgeActionHandlerAfterNative(options.action, handler, () =>
            nativeSetActionHandlerPromise(options, handler),
          );
          return;
        }
        if (await nativeMediaSessionSupportsActionHandlerEnabled(readDiagnosticState)) {
          await commitBridgeActionHandlerAfterNative(options.action, handler, () =>
            ensureNativeActionListener(register),
          );
          return;
        }
        await ensureNativeActionListener();
        await applyIosLinkedLegacySetActionHandler(options, handler, nativeSetActionHandlerPromise);
      });
    }

    if (platform === 'android') {
      if (androidUsesActionHandlerListener() && MediaSessionNative.setActionHandlerListener) {
        return runAndroidLegacyActionTurn(options.action, () =>
          commitBridgeActionHandlerAfterNative(options.action, handler, () =>
            ensureNativeActionListener(() => MediaSessionNative.setActionHandlerListener!({ ...options, enabled })),
          ),
        );
      }
      if (androidUsesActionHandlerCallback()) {
        await runAndroidLegacyActionTurn(options.action, async () => {
          await releaseAndroidLegacyActionCallback(options.action);
          if (enabled) {
            await trackAndroidLegacyActionCallbackFromRegistration(
              options.action,
              MediaSessionNative.setActionHandler(options, handler),
            );
            setBridgeActionHandler(options.action, handler);
          } else {
            await MediaSessionNative.setActionHandler({ ...options, enabled: false });
            setBridgeActionHandler(options.action, handler);
          }
        });
        return;
      }
      return runAndroidLegacyActionTurn(options.action, () =>
        commitBridgeActionHandlerAfterNative(options.action, handler, () => ensureNativeActionListener(register)),
      );
    }

    await commitBridgeActionHandlerAfterNative(options.action, handler, () =>
      nativeSetActionHandlerPromise(options, handler),
    );
  },
};

export * from './definitions';
export { MediaSession };

import { Capacitor, registerPlugin } from '@capacitor/core';

import { dispatchBridgeActionHandler, setBridgeActionHandler } from './action-handler-bridge';
import { androidUsesActionHandlerCallback, androidUsesActionHandlerListener } from './android-action-handler-mode';
import {
  releaseAndroidLegacyActionCallback,
  runAndroidLegacyActionTurn,
  trackAndroidLegacyActionCallbackFromRegistration,
} from './android-legacy-action-callbacks';
import type { ActionDetails, ActionHandler, ActionHandlerOptions, MediaSessionPlugin } from './definitions';
import {
  legacyIosNativeNeedsReattachAfterDisable,
  legacyIosNativeTargetIsActive,
  legacyIosNativeTargetIsTracked,
  markLegacyIosNativeTargetRegistered,
  markLegacyIosNativeTargetSuspended,
  shouldAttemptLegacyIosNativeTarget,
} from './ios-legacy-action-handler';
import { runIosSetActionHandlerTurn } from './ios-set-action-handler-turn';
import {
  nativeMediaSessionPluginIsLinked,
  nativeMediaSessionSupportsActionHandlerEnabled,
} from './native-media-session-capabilities';
import { commitBridgeActionHandlerAfterNative } from './set-action-handler-commit';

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

    if (platform === 'ios') {
      return runIosSetActionHandlerTurn(async () => {
        if (!nativeMediaSessionPluginIsLinked()) {
          await commitBridgeActionHandlerAfterNative(options.action, handler, () =>
            nativeSetActionHandlerPromise(options, handler),
          );
          return;
        }
        await ensureNativeActionListener();
        if (await nativeMediaSessionSupportsActionHandlerEnabled(readDiagnosticState)) {
          await commitBridgeActionHandlerAfterNative(options.action, handler, () =>
            nativeSetActionHandlerPromise({ ...options, enabled }),
          );
          return;
        }
        if (!enabled) {
          if (legacyIosNativeTargetIsActive(options.action) || legacyIosNativeTargetIsTracked(options.action)) {
            await nativeSetActionHandlerPromise({ ...options, enabled: false });
            markLegacyIosNativeTargetSuspended(options.action);
          }
          setBridgeActionHandler(options.action, handler);
          return;
        }
        if (shouldAttemptLegacyIosNativeTarget(options.action, true)) {
          await nativeSetActionHandlerPromise({ action: options.action });
          markLegacyIosNativeTargetRegistered(options.action);
        } else if (legacyIosNativeNeedsReattachAfterDisable(options.action, true)) {
          await nativeSetActionHandlerPromise({ action: options.action });
          markLegacyIosNativeTargetRegistered(options.action);
        }
        setBridgeActionHandler(options.action, handler);
      });
    }

    if (platform === 'android') {
      if (androidUsesActionHandlerListener() && MediaSessionNative.setActionHandlerListener) {
        await ensureNativeActionListener();
        await commitBridgeActionHandlerAfterNative(options.action, handler, () =>
          MediaSessionNative.setActionHandlerListener!({ ...options, enabled }),
        );
        return;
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
      await ensureNativeActionListener();
      await commitBridgeActionHandlerAfterNative(options.action, handler, () =>
        nativeSetActionHandlerPromise({ ...options, enabled }),
      );
      return;
    }

    await commitBridgeActionHandlerAfterNative(options.action, handler, () =>
      nativeSetActionHandlerPromise(options, handler),
    );
  },
};

export * from './definitions';
export { MediaSession };

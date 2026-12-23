import { Capacitor, registerPlugin } from '@capacitor/core';

import { dispatchBridgeActionHandler, setBridgeActionHandler } from './action-handler-bridge';
import type { ActionDetails, ActionHandlerOptions, MediaSessionPlugin } from './definitions';

type NativeActionHandlerOptions = ActionHandlerOptions & {
  enabled?: boolean;
};

type NativeMediaSessionPlugin = MediaSessionPlugin & {
  addListener(
    eventName: 'actionHandler',
    listenerFunc: (event: ActionDetails) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  setActionHandler(options: NativeActionHandlerOptions): Promise<void>;
};

const MediaSessionNative = registerPlugin<NativeMediaSessionPlugin>('MediaSession', {
  web: () => import('./web').then((m) => new m.MediaSessionWeb()),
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

const MediaSession: MediaSessionPlugin = {
  setMetadata: (options) => MediaSessionNative.setMetadata(options),
  setPlaybackState: (options) => MediaSessionNative.setPlaybackState(options),
  setPositionState: (options) => MediaSessionNative.setPositionState(options),
  getPluginVersion: () => MediaSessionNative.getPluginVersion(),
  getDiagnosticState: () =>
    MediaSessionNative.getDiagnosticState?.() ?? Promise.resolve({ orphanMediaButtonGuardCount: 0 }),
  async setActionHandler(options, handler) {
    const platform = Capacitor.getPlatform();

    if (platform === 'ios' || platform === 'android') {
      await ensureNativeActionListener();
      setBridgeActionHandler(options.action, handler);
      await MediaSessionNative.setActionHandler({ ...options, enabled: handler != null });
      return;
    }

    await MediaSessionNative.setActionHandler(options, handler);
  },
};

export * from './definitions';
export { MediaSession };

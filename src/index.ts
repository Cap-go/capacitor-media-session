import { Capacitor, registerPlugin } from '@capacitor/core';

import { dispatchBridgeActionHandler, setBridgeActionHandler } from './action-handler-bridge';
import type { ActionDetails, ActionHandler, ActionHandlerOptions, MediaSessionPlugin } from './definitions';

type NativeActionHandlerOptions = ActionHandlerOptions & {
  enabled?: boolean;
};

type NativeMediaSessionPlugin = MediaSessionPlugin & {
  addListener(
    eventName: 'actionHandler',
    listenerFunc: (event: ActionDetails) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  setActionHandler(options: NativeActionHandlerOptions, handler?: ActionHandler | null): Promise<void>;
};

const MediaSessionNative = registerPlugin<NativeMediaSessionPlugin>('MediaSession', {
  web: () => import('./web').then((m) => new m.MediaSessionWeb()),
});

let iosActionListenerRegistration: Promise<void> | undefined;

async function ensureIosActionListener(): Promise<void> {
  if (Capacitor.getPlatform() !== 'ios') {
    return;
  }
  if (!iosActionListenerRegistration) {
    iosActionListenerRegistration = MediaSessionNative.addListener('actionHandler', (event) => {
      dispatchBridgeActionHandler(event);
    }).then(() => undefined);
  }
  await iosActionListenerRegistration;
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

    if (platform === 'ios') {
      await ensureIosActionListener();
      setBridgeActionHandler(options.action, handler);
      await MediaSessionNative.setActionHandler({ ...options, enabled: handler != null });
      return;
    }

    if (platform === 'android') {
      if (handler) {
        await MediaSessionNative.setActionHandler(options, handler);
        return;
      }
      await MediaSessionNative.setActionHandler({ ...options, enabled: false });
      return;
    }

    await MediaSessionNative.setActionHandler(options, handler);
  },
};

export * from './definitions';
export { MediaSession };

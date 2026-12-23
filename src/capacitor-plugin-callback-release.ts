import { Capacitor } from '@capacitor/core';

const MEDIA_SESSION_PLUGIN = 'MediaSession';

type BridgeCapacitor = {
  removeListener?: (pluginName: string, callbackId: string, eventName: string, callback: () => void) => void;
  nativeCallback?: (pluginName: string, methodName: string, options?: object, callback?: () => void) => string;
};

function bridgeCapacitor(): BridgeCapacitor {
  const globalCap = (globalThis as { Capacitor?: BridgeCapacitor }).Capacitor;
  if (globalCap?.removeListener != null || globalCap?.nativeCallback != null) {
    return globalCap;
  }
  return Capacitor as unknown as BridgeCapacitor;
}

/** Drop a retained RETURN_CALLBACK entry using Capacitor 9 bridge `removeListener` (native-bridge.js). */
export function releaseCapacitorPluginCallbackId(callbackId: string, eventName = ''): void {
  if (callbackId === '' || callbackId === '-1') {
    return;
  }
  const cap = bridgeCapacitor();
  if (typeof cap.removeListener === 'function') {
    cap.removeListener(MEDIA_SESSION_PLUGIN, callbackId, eventName, () => undefined);
    return;
  }
  if (typeof cap.nativeCallback !== 'function') {
    return;
  }
  cap.nativeCallback(MEDIA_SESSION_PLUGIN, 'removeListener', {
    callbackId,
    eventName,
  });
}

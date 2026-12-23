import { Capacitor } from '@capacitor/core';

import { mediaSessionPluginHeaders } from './native-media-session-capabilities';
import { getMediaSessionMethodRtype } from './native-plugin-headers';

/** Native ships `setActionHandlerListener` as a promise method (listener + notifyListeners delivery). */
export function androidUsesActionHandlerListener(): boolean {
  if (Capacitor.getPlatform() !== 'android') {
    return false;
  }
  return getMediaSessionMethodRtype('setActionHandlerListener', mediaSessionPluginHeaders()) === 'promise';
}

/** Legacy Android retained per-action JS callbacks via RETURN_CALLBACK `setActionHandler`. */
export function androidUsesActionHandlerCallback(): boolean {
  if (Capacitor.getPlatform() !== 'android') {
    return false;
  }
  return getMediaSessionMethodRtype('setActionHandler', mediaSessionPluginHeaders()) === 'callback';
}

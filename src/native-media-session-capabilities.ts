import { Capacitor } from '@capacitor/core';

import { getMediaSessionMethodRtype, type PluginHeader } from './native-plugin-headers';

export function mediaSessionPluginHeaders(): PluginHeader[] | undefined {
  return (Capacitor as unknown as { PluginHeaders?: PluginHeader[] }).PluginHeaders;
}

/** Capacitor linked the native MediaSession binary (not the registered web fallback). */
export function nativeMediaSessionPluginIsLinked(): boolean {
  if (!Capacitor.isNativePlatform()) {
    return false;
  }
  return mediaSessionPluginHeaders()?.some((entry) => entry.name === 'MediaSession') ?? false;
}

/** Native setActionHandler honors `enabled: false` (introduced with getDiagnosticState on this plugin). */
export function nativeMediaSessionSupportsActionHandlerEnabled(): boolean {
  const headers = mediaSessionPluginHeaders();
  return getMediaSessionMethodRtype('getDiagnosticState', headers) === 'promise';
}

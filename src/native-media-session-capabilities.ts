import { Capacitor } from '@capacitor/core';

import { iosState } from './action-handler-state';
import type { DiagnosticState } from './definitions';
import { type PluginHeader } from './native-plugin-headers';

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

/** Native setActionHandler honors `enabled: false` (see DiagnosticState.setActionHandlerHonorsEnabled). */
export async function nativeMediaSessionSupportsActionHandlerEnabled(
  readDiagnosticState: () => Promise<DiagnosticState>,
): Promise<boolean> {
  if (iosState.supportsEnabled !== undefined) {
    return iosState.supportsEnabled;
  }
  if (!nativeMediaSessionPluginIsLinked()) {
    iosState.supportsEnabled = false;
    return false;
  }
  try {
    const state = await readDiagnosticState();
    const supports = state.setActionHandlerHonorsEnabled === true;
    iosState.supportsEnabled = supports;
    return supports;
  } catch {
    return false;
  }
}

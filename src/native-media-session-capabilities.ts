import { Capacitor } from '@capacitor/core';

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

let cachedSupportsActionHandlerEnabled: boolean | undefined;

export function resetNativeMediaSessionCapabilityCacheForTesting(): void {
  cachedSupportsActionHandlerEnabled = undefined;
}

/** Native setActionHandler honors `enabled: false` (see DiagnosticState.setActionHandlerHonorsEnabled). */
export async function nativeMediaSessionSupportsActionHandlerEnabled(
  readDiagnosticState: () => Promise<DiagnosticState>,
): Promise<boolean> {
  if (cachedSupportsActionHandlerEnabled !== undefined) {
    return cachedSupportsActionHandlerEnabled;
  }
  if (!nativeMediaSessionPluginIsLinked()) {
    cachedSupportsActionHandlerEnabled = false;
    return false;
  }
  try {
    const state = await readDiagnosticState();
    cachedSupportsActionHandlerEnabled = state.setActionHandlerHonorsEnabled === true;
  } catch {
    cachedSupportsActionHandlerEnabled = false;
  }
  return cachedSupportsActionHandlerEnabled;
}

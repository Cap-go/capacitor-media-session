import { Capacitor } from '@capacitor/core';

type PluginMethodHeader = { name: string; rtype?: 'promise' | 'callback' };
type PluginHeader = { name: string; methods: PluginMethodHeader[] };

export function getMediaSessionMethodRtype(
  methodName: string,
  headers: PluginHeader[] | undefined,
): 'promise' | 'callback' | undefined {
  const plugin = headers?.find((entry) => entry.name === 'MediaSession');
  return plugin?.methods.find((method) => method.name === methodName)?.rtype;
}

function pluginHeaders(): PluginHeader[] | undefined {
  return (Capacitor as unknown as { PluginHeaders?: PluginHeader[] }).PluginHeaders;
}

/** Native ships `setActionHandlerListener` as a promise method (listener + notifyListeners delivery). */
export function androidUsesActionHandlerListener(): boolean {
  if (Capacitor.getPlatform() !== 'android') {
    return false;
  }
  return getMediaSessionMethodRtype('setActionHandlerListener', pluginHeaders()) === 'promise';
}

/** Legacy Android retained per-action JS callbacks via RETURN_CALLBACK `setActionHandler`. */
export function androidUsesActionHandlerCallback(): boolean {
  if (Capacitor.getPlatform() !== 'android') {
    return false;
  }
  return getMediaSessionMethodRtype('setActionHandler', pluginHeaders()) === 'callback';
}

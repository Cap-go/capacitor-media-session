export type PluginMethodHeader = { name: string; rtype?: 'promise' | 'callback' };
export type PluginHeader = { name: string; methods: PluginMethodHeader[] };

export function getMediaSessionMethodRtype(
  methodName: string,
  headers: PluginHeader[] | undefined,
): 'promise' | 'callback' | undefined {
  const plugin = headers?.find((entry) => entry.name === 'MediaSession');
  return plugin?.methods.find((method) => method.name === methodName)?.rtype;
}

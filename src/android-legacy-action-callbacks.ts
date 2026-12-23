import type { MediaSessionAction } from './definitions';

const androidLegacyCallbackIds = new Map<MediaSessionAction, string>();

type CapacitorFromNative = (result: {
  callbackId: string;
  pluginId: string;
  methodName: string;
  save: boolean;
  success: boolean;
  data: null;
}) => void;

function dropCapacitorJsCallback(callbackId: string): void {
  const globalScope = globalThis as unknown as { Capacitor?: { fromNative?: CapacitorFromNative } };
  const fromNative = globalScope.Capacitor?.fromNative;
  if (typeof fromNative !== 'function') {
    return;
  }
  fromNative({
    callbackId,
    pluginId: 'MediaSession',
    methodName: 'setActionHandler',
    save: false,
    success: true,
    data: null,
  });
}

export function releaseAndroidLegacyActionCallback(action: MediaSessionAction): void {
  const callbackId = androidLegacyCallbackIds.get(action);
  if (!callbackId) {
    return;
  }
  androidLegacyCallbackIds.delete(action);
  dropCapacitorJsCallback(callbackId);
}

export function trackAndroidLegacyActionCallback(action: MediaSessionAction, callbackId: unknown): void {
  if (typeof callbackId !== 'string' || callbackId === '' || callbackId === '-1') {
    return;
  }
  androidLegacyCallbackIds.set(action, callbackId);
}

export async function trackAndroidLegacyActionCallbackFromRegistration(
  action: MediaSessionAction,
  registration: unknown,
): Promise<void> {
  const resolved = await Promise.resolve(registration as PromiseLike<unknown>);
  trackAndroidLegacyActionCallback(action, resolved);
}

export function androidLegacyCallbackCountForTesting(): number {
  return androidLegacyCallbackIds.size;
}

import { setBridgeActionHandler } from './action-handler-bridge';
import type { ActionHandler, ActionHandlerOptions, MediaSessionPlugin } from './definitions';
import {
  legacyIosNativeNeedsReattachAfterDisable,
  legacyIosNativeTargetIsActive,
  legacyIosNativeTargetIsTracked,
  markLegacyIosNativeTargetRegistered,
  markLegacyIosNativeTargetSuspended,
  shouldAttemptLegacyIosNativeTarget,
} from './ios-legacy-action-handler';

export type IosLegacyNativeSetActionHandler = (
  options: ActionHandlerOptions & { enabled?: boolean },
  handler?: ActionHandler | null,
) => Promise<void>;

export async function applyIosLinkedLegacySetActionHandler(
  options: ActionHandlerOptions,
  handler: ActionHandler | null,
  native: IosLegacyNativeSetActionHandler,
): Promise<void> {
  const enabled = handler != null;
  if (!enabled) {
    if (legacyIosNativeTargetIsActive(options.action) || legacyIosNativeTargetIsTracked(options.action)) {
      await native({ ...options, enabled: false });
      markLegacyIosNativeTargetSuspended(options.action);
    }
    setBridgeActionHandler(options.action, handler);
    return;
  }
  if (shouldAttemptLegacyIosNativeTarget(options.action, true)) {
    await native({ action: options.action });
    markLegacyIosNativeTargetRegistered(options.action);
  } else if (legacyIosNativeNeedsReattachAfterDisable(options.action, true)) {
    await native({ action: options.action });
    markLegacyIosNativeTargetRegistered(options.action);
  }
  setBridgeActionHandler(options.action, handler);
}

export type { MediaSessionPlugin };

import type { ActionHandler, MediaSessionAction } from './definitions';

export const actionHandlers = new Map<MediaSessionAction, ActionHandler>();

type LegacyCallbackRelease = () => void | Promise<void>;
export const androidLegacyCallbackReleases = new Map<MediaSessionAction, LegacyCallbackRelease>();
export const androidLegacyRegistrationTurn = new Map<MediaSessionAction, Promise<void>>();

/** Native RETURN_CALLBACK / legacy listener target is installed for this action. */
export const legacyIosNativeRegisteredActions = new Set<MediaSessionAction>();
/** Native remote target is currently attached (cleared on legacy disable). */
export const legacyIosNativeTargetActive = new Set<MediaSessionAction>();
export const iosState = {
  turn: Promise.resolve(),
  supportsEnabled: undefined as boolean | undefined,
};

import type { ActionHandler, MediaSessionAction } from './definitions';

export const actionHandlers = new Map<MediaSessionAction, ActionHandler>();
export const androidRegistrationTurns = new Map<MediaSessionAction, Promise<void>>();
export const iosState = { turn: Promise.resolve() };

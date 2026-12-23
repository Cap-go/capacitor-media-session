import { androidRegistrationTurns } from './action-handler-state';
import type { MediaSessionAction } from './definitions';

export function runAndroidActionTurn(action: MediaSessionAction, work: () => Promise<void>): Promise<void> {
  const previous = androidRegistrationTurns.get(action) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(work);
  androidRegistrationTurns.set(action, next);
  return next;
}

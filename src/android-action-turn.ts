import { androidRegistrationTurns } from './action-handler-state';
import type { MediaSessionAction } from './definitions';

let lastReset = Promise.resolve();

export function runAndroidListenerReset(work: () => Promise<void>): Promise<void> {
  const pending = [lastReset, ...androidRegistrationTurns.values()];
  androidRegistrationTurns.clear();
  lastReset = Promise.all(pending.map((turn) => turn.catch(() => undefined))).then(work);
  return lastReset;
}

export function runAndroidActionTurn(action: MediaSessionAction, work: () => Promise<void>): Promise<void> {
  const previous = androidRegistrationTurns.get(action) ?? lastReset;
  const next = previous.catch(() => undefined).then(work);
  androidRegistrationTurns.set(action, next);
  return next;
}

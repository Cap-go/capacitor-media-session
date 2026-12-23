import type { ActionHandler, MediaSessionAction } from './definitions';

export const actionHandlers = new Map<MediaSessionAction, ActionHandler>();

// All platforms share a single order for observers, internal subscriptions,
// registration and bulk removal. A rejection only fails its own caller.
let turn = Promise.resolve();
export function runListenerTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = turn.then(work);
  turn = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

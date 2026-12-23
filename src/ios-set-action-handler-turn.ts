import { iosState } from './action-handler-state';

export function runIosSetActionHandlerTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = iosState.turn.catch(() => undefined).then(work);
  iosState.turn = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

let iosSetActionHandlerTurn: Promise<void> = Promise.resolve();

export function runIosSetActionHandlerTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = iosSetActionHandlerTurn.catch(() => undefined).then(work);
  iosSetActionHandlerTurn = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function resetIosSetActionHandlerTurnForTesting(): void {
  iosSetActionHandlerTurn = Promise.resolve();
}

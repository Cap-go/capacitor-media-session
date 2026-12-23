import type { ActionDetails } from './definitions';

type ListenerHandle = { remove: () => Promise<void> };
type ActionListenerRegistration = {
  addListener(eventName: 'actionHandler', listenerFunc: (event: ActionDetails) => void): Promise<ListenerHandle>;
  getDiagnosticState?(): Promise<{ actionListenerGeneration?: number }>;
};

// Share pending registrations too. Only a native reset invalidates the callback.
const listeners = new WeakMap<ActionListenerRegistration, { generation?: number; handle: Promise<ListenerHandle> }>();

export async function ensureNativeActionListenerWithDispatch(
  native: ActionListenerRegistration,
  dispatch: (event: ActionDetails) => void,
): Promise<void> {
  let generation: number | undefined;
  try {
    generation = (await native.getDiagnosticState?.())?.actionListenerGeneration;
  } catch {
    // Older native bridges may not implement diagnostics.
  }
  const current = listeners.get(native);
  if (current && (generation === undefined || current.generation === generation)) {
    await current.handle;
    return;
  }
  const handle = native.addListener('actionHandler', (event) => dispatch(event));
  listeners.set(native, { generation, handle });
  try {
    await handle;
  } catch (error) {
    if (listeners.get(native)?.handle === handle) {
      listeners.delete(native);
    }
    throw error;
  }
  if (current) {
    await (await current.handle).remove();
  }
}

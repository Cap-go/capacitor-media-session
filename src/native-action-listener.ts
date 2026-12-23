import type { ActionDetails } from './definitions';

let nativeActionListenerRegistration: Promise<void> | undefined;

type ActionListenerRegistration = {
  addListener(
    eventName: 'actionHandler',
    listenerFunc: (event: ActionDetails) => void,
  ): Promise<{ remove: () => Promise<void> }>;
};

export async function ensureNativeActionListenerWithDispatch(
  native: ActionListenerRegistration,
  dispatch: (event: ActionDetails) => void,
): Promise<void> {
  if (!nativeActionListenerRegistration) {
    nativeActionListenerRegistration = (async () => {
      const handle = await native.addListener('actionHandler', (event) => {
        dispatch(event);
      });
      const nativeRemove = handle.remove.bind(handle);
      handle.remove = async () => {
        nativeActionListenerRegistration = undefined;
        await nativeRemove();
      };
    })().catch((error) => {
      nativeActionListenerRegistration = undefined;
      throw error;
    });
  }
  await nativeActionListenerRegistration;
}

export function clearNativeActionListenerRegistration(): void {
  nativeActionListenerRegistration = undefined;
}

// b2f8f89 src/index.ts with local import paths adjusted for the test directory.
import { registerPlugin } from '@capacitor/core';

import type { MediaSessionPlugin } from '../definitions';

const MediaSession = registerPlugin<MediaSessionPlugin>('MediaSession', {
  web: () => import('../web').then((m) => new m.MediaSessionWeb()),
  ios: () => import('../web').then((m) => new m.MediaSessionWeb()),
});

export * from '../definitions';
export { MediaSession };

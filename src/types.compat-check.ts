import { MediaSession, type MediaSessionPlugin } from '../dist/esm/index';
import { MediaSessionWeb } from '../dist/esm/web';

const mockPlugin: MediaSessionPlugin = {
  async setMetadata() {},
  async setPlaybackState() {},
  async setActionHandler() {},
  async setPositionState() {},
  async getPluginVersion() {
    return { version: '9.0.4' };
  },
};

const webPlugin: MediaSessionPlugin = new MediaSessionWeb();

const removeAll = (): Promise<void> => MediaSession.removeAllListeners();

export const mediaSessionTypeCompatCheck = {
  mockPlugin,
  webPlugin,
  removeAll,
};

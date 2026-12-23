export interface MediaImage {
  src: string;
  sizes?: string;
  type?: string;
}

export type MediaSessionPlaybackState = 'none' | 'paused' | 'playing';

export type MediaSessionAction =
  'play' | 'pause' | 'seekbackward' | 'seekforward' | 'previoustrack' | 'nexttrack' | 'seekto' | 'stop';

export interface MetadataOptions {
  album?: string;
  artist?: string;
  artwork?: MediaImage[];
  title?: string;
}

export interface PlaybackStateOptions {
  playbackState: MediaSessionPlaybackState;
}

export interface ActionHandlerOptions {
  action: MediaSessionAction;
}

export type ActionHandler = (details: ActionDetails) => void;

interface ActionDetails {
  action: MediaSessionAction;
  seekTime?: number | null;
}

export interface PositionStateOptions {
  duration?: number;
  playbackRate?: number;
  position?: number;
}

export interface DiagnosticState {
  orphanMediaButtonGuardCount: number;
}

export interface MediaSessionPlugin {
  /**
   * Sets metadata of the currently playing media.
   * On iOS, replaces title, artist, album and artwork on each call. Omitted fields are cleared.
   */
  setMetadata(options: MetadataOptions): Promise<void>;
  /**
   * Updates the playback state of the media session.
   */
  setPlaybackState(options: PlaybackStateOptions): Promise<void>;
  /**
   * Registers a handler for a media session action.
   * Replaces any prior handler for the same action. Pass null to remove it.
   *
   * Full replacement and reset support (issue #68) requires an updated native binary.
   * After a JavaScript-only update, older iOS binaries can deliver duplicate events
   * because they keep adding targets across registrations and WebView reloads.
   * Older Android binaries can retain callbacks after a native listener reset.
   *
   * The current JS wrapper stamps native registrations with the listener generation.
   * Updated binaries treat unstamped calls from older JS or direct bridge clients as
   * generation zero. After a listener reset or navigation, those calls cannot register
   * actions, even with a new listener. This prevents queued calls from a previous
   * WebView from enabling actions. Use the current wrapper to register again.
   *
   * On iOS, the plugin leaves a command's enabled state alone if it was already enabled
   * at first registration. Otherwise the plugin enables it and restores it to disabled
   * on unregister, listener reset or plugin release. iOS cannot distinguish a later host
   * enable from the plugin's own enable. Enable shared commands before registration
   * to keep them enabled. The plugin removes only its own targets.
   */
  setActionHandler(options: ActionHandlerOptions, handler: ActionHandler | null): Promise<void>;
  /**
   * Removes all plugin listeners and clears action registrations. Older iOS binaries
   * keep their native command targets until the app restarts.
   * Call setActionHandler again to resume receiving an action.
   */
  removeAllListeners(): Promise<void>;
  /**
   * Updates position state for the active media session.
   */
  setPositionState(options: PositionStateOptions): Promise<void>;

  /**
   * Get the native Capacitor plugin version
   *
   * @returns {Promise<{ id: string }>} an Promise with version for this device
   * @throws An error if the something went wrong
   */
  getPluginVersion(): Promise<{ version: string }>;
  /**
   * Android diagnostics for integration tests. Other platforms return a zero guard count.
   */
  getDiagnosticState?(): Promise<DiagnosticState>;
}

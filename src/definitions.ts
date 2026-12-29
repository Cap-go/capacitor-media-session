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
   * Older JS running on an updated binary, for example after a live update rollback,
   * sends no stamp and can still register actions on every page load. Unstamped calls
   * that a previous page queued before a navigation are rejected. A call that the
   * previous page sends while the next page is already loading cannot be told apart
   * without a stamp and is accepted, as on older binaries.
   *
   * On updated Android binaries, this handler is the only one called for an action.
   * A direct "actionHandler" listener is not also called. On iOS, that listener keeps
   * receiving every enabled action, in addition to this handler.
   *
   * On iOS, the plugin leaves a command's enabled state alone if it was already enabled
   * at first registration. Otherwise the plugin enables it and restores it to disabled
   * on unregister, listener reset or plugin release. iOS cannot distinguish a later host
   * enable from the plugin's own enable. Enable shared commands before registration
   * to keep them enabled. The plugin removes only its own targets.
   * Replacing a registered handler keeps the command's current state, so a command the
   * host disabled in the meantime stays disabled. Pass null and register again to enable
   * it, unless another instance of this plugin still has the action registered.
   */
  setActionHandler(options: ActionHandlerOptions, handler: ActionHandler | null): Promise<void>;
  /**
   * Removes all plugin listeners and clears action registrations. Older iOS binaries
   * keep their native command targets until the app restarts.
   * In browsers, this clears every action registered through the plugin. The Media Session
   * API cannot report the current handler, so a handler that other code has since set on
   * navigator.mediaSession for the same action is cleared too.
   * Call setActionHandler again to resume receiving an action.
   */
  removeAllListeners?(): Promise<void>;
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

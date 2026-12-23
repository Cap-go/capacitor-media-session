/// <reference types="@capacitor/cli" />

declare module '@capacitor/cli' {
  export interface PluginsConfig {
    /**
     * Configure MediaSession in `capacitor.config` under `plugins.MediaSession`.
     */
    MediaSession?: {
      /**
       * Android only. When `"always"`, the foreground media session service starts at plugin
       * load and stays running. When omitted, the service starts only during playback.
       *
       * @example "always"
       */
      foregroundService?: 'always' | '';
      /**
       * iOS only. When `true` (default), `setPlaybackState({ playbackState: 'playing' })`
       * changes an audio session that is exactly `.soloAmbient` category, `.default` mode
       * and no options to `.playback` before activating it, so audio keeps playing when the
       * device locks or the Silent switch is on.
       *
       * iOS cannot tell an untouched session from one the app set to that exact default
       * on purpose, so both are upgraded. Every other host-configured category, mode and
       * options (for example `.ambient`, or `.playback` with `.mixWithOthers`) is never changed.
       *
       * Set to `false` to skip the upgrade entirely and keep `.soloAmbient` / `.default` / `[]`.
       *
       * Behaviour change: starting with the first release after 9.0.0 the upgrade is on by default.
       *
       * @default true
       * @example false
       */
      iosAutoConfigureAudioSession?: boolean;
    };
  }
}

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

export interface ActionDetails {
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
  /** True when native setActionHandler honors `enabled: false` (plugin builds that ship this PR). */
  setActionHandlerHonorsEnabled?: boolean;
}

export interface MediaSessionPlugin {
  /**
   * Sets metadata of the currently playing media.
   * Replaces title, artist, album and artwork on each call. Omitted fields are cleared.
   */
  setMetadata(options: MetadataOptions): Promise<void>;
  /**
   * Updates the playback state of the media session.
   */
  setPlaybackState(options: PlaybackStateOptions): Promise<void>;
  /**
   * Registers a handler for a media session action.
   * Replaces any prior handler for the same action. Pass null to remove it.
   */
  setActionHandler(options: ActionHandlerOptions, handler: ActionHandler | null): Promise<void>;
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

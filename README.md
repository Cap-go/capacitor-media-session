# Capacitor Media Session Plugin: Lock Screen and Notification Controls

<a id="capgocapacitor-media-session"></a>

Show now-playing info and media controls on the lock screen, notification shade and control center for audio or video in your Capacitor app. Install `@capgo/capacitor-media-session` for this Capacitor media session plugin on iOS (Now Playing via MediaPlayer), Android (media session service with lock screen and notification media controls), and Web (browser Media Session API), in Ionic and plain Capacitor apps.

<a href="https://capgo.app/?ref=plugin_media_session"><img src="https://capgo.app/readme-banner.svg?repo=Cap-go/capacitor-media-session" alt="Capgo - Build Capacitor apps with AI, ship updates instantly" /></a>

<div align="center">
  <p><b>Capgo</b>: push fixes to your Capacitor users in minutes, build signed iOS and Android apps without a Mac, and roll back in one click.</p>
  <h2><a href="https://capgo.app/register/?ref=plugin_media_session">➡️ Get started for free</a></h2>
  <p>14-day free trial</p>
</div>

> 🤖 **Building with an AI coding agent?** Install [Capgo skills](https://capgo.app/skills/?ref=plugin_media_session) so Claude Code, Codex, Cursor, Copilot, or Gemini CLI know how to install and use `@capgo/capacitor-media-session` in your Capacitor app: `npx skills add Cap-go/capgo-skills`. Then ask your agent: *"Add @capgo/capacitor-media-session to my Capacitor app and wire it up."* [Agent setup guides](https://capgo.app/agents/?ref=plugin_media_session) · [Hosted MCP](https://capgo.app/docs/ai/mcp/?ref=plugin_media_session)

<p align="center">
  <img src="https://raw.githubusercontent.com/Cap-go/capacitor-media-session/main/assets/github-social-preview.png" alt="@capgo/capacitor-media-session for Capacitor apps" width="300" />
</p>

## Built and maintained with AI

We build, improve and fix our plugins with heavy use of AI, so issues usually get fixed in under a day and pull requests get feedback the same day. A human still reviews, tests and merges 50+ pull requests daily.

- Most plugin issues get a fix pull request the same day, often within a couple of hours, and are usually resolved in one to two days.
- Every pull request goes through our AI review system, usually within minutes.
- Our AI pre-checks tests, code review, conventions and security, then a human reviews, tests and merges.
- A human, Martin, reviews, tests and merges 50+ pull requests every day.
- In the last 90 days, 95% of plugin issues were resolved.

[Learn more about how we build with AI](https://capgo.app/docs/plugins/ai-engineering/)

## Key features

- **Metadata**: `setMetadata()` sets title, artist, album and artwork.
- **Playback state**: `setPlaybackState()` shows playing, paused or none.
- **Remote controls**: `setActionHandler()` handles play, pause, seek, next and previous.
- **Progress**: `setPositionState()` updates duration, position and playback rate.
- **Platforms**: iOS, Android and Web. iOS uses MediaPlayer now playing info, Android uses a media session service. Web uses the Media Session API.
- **Android background safety**: hardware media keys that start the service without an initialized media session no longer crash the app; the service briefly satisfies foreground requirements and exits.

## Documentation

Read the full [Capacitor Media Session plugin documentation](https://capgo.app/docs/plugins/media-session/) and [getting started guide](https://capgo.app/docs/plugins/media-session/getting-started/) on the Capgo docs.

<a id="compatibility"></a>
## Capacitor version compatibility

| Plugin version | Capacitor compatibility | Maintained |
| -------------- | ----------------------- | ---------- |
| v9.\*.\* | v9.\*.\* | ✅ |
| v8.\*.\* | v8.\*.\* | On demand |
| v7.\*.\*       | v7.\*.\*                | On demand   |
| v6.\*.\*       | v6.\*.\*                | ❌          |
| v5.\*.\*       | v5.\*.\*                | ❌          |

> **Note:** The major version of this plugin follows the major version of Capacitor. Use the version that matches your Capacitor installation (e.g., plugin v9 for Capacitor 9). Only the latest major version is actively maintained.

On Capacitor 8? See [Migrating from v8 to v9](#migrating-from-v8-to-v9).

<a id="install"></a>
## Install the Capacitor Media Session plugin

You can use our AI-Assisted Setup to install the plugin. Add the Capgo skills to your AI tool using the following command:

```bash
npx skills add https://github.com/cap-go/capacitor-skills --skill capacitor-plugins
```

Then use the following prompt:

```text
Use the `capacitor-plugins` skill from `cap-go/capacitor-skills` to install the `@capgo/capacitor-media-session` plugin in my project.
```

If you prefer Manual Setup, install the plugin by running the following commands and follow the platform-specific instructions below:

```bash
npm install @capgo/capacitor-media-session
npx cap sync
```

## Configuration

<docgen-config>
<!--Update the source file JSDoc comments and rerun docgen to update the docs below-->

Configure MediaSession in `capacitor.config` under `plugins.MediaSession`.

| Prop                               | Type                        | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Default           |
| ---------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| **`foregroundService`**            | <code>'' \| 'always'</code> | Android only. When `"always"`, the foreground media session service starts at plugin load and stays running. When omitted, the service starts only during playback.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |                   |
| **`iosAutoConfigureAudioSession`** | <code>boolean</code>        | iOS only. When `true` (default), `setPlaybackState({ playbackState: 'playing' })` changes an audio session that is exactly `.soloAmbient` category, `.default` mode and no options to `.playback` before activating it, so audio keeps playing when the device locks or the Silent switch is on. iOS cannot tell an untouched session from one the app set to that exact default on purpose, so both are upgraded. Every other host-configured category, mode and options (for example `.ambient`, or `.playback` with `.mixWithOthers`) is never changed. Set to `false` to skip the upgrade entirely and keep `.soloAmbient` / `.default` / `[]`. Behaviour change: starting with the first release after 9.0.0 the upgrade is on by default. | <code>true</code> |

### Examples

In `capacitor.config.json`:

```json
{
  "plugins": {
    "MediaSession": {
      "foregroundService": "always",
      "iosAutoConfigureAudioSession": false
    }
  }
}
```

In `capacitor.config.ts`:

```ts
/// <reference types="@capgo/capacitor-media-session" />

import { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  plugins: {
    MediaSession: {
      foregroundService: "always",
      iosAutoConfigureAudioSession: false,
    },
  },
};

export default config;
```

</docgen-config>

### Behaviour change: iOS audio session on `playing`

Starting with the first release after 9.0.0, `setPlaybackState({ playbackState: 'playing' })` on iOS changes an audio session that is exactly `.soloAmbient` category, `.default` mode and no options to `.playback` before activating it. This covers an untouched session and also an app that set that exact default tuple on purpose, because iOS cannot tell them apart. Any other host-configured category, mode or options is never changed. To keep `.soloAmbient` / `.default` / `[]`, set `iosAutoConfigureAudioSession: false` (see [Configuration](#configuration)).

<a id="migrating-from-v8-to-v9"></a>
## Migrating from v8 to v9

v9 of `@capgo/capacitor-media-session` targets Capacitor 9. Update Capacitor and this plugin together, then sync the native projects:

```bash
npm install @capacitor/core@^9.0.0 @capacitor/cli@^9.0.0 @capacitor/ios@^9.0.0 @capacitor/android@^9.0.0 @capgo/capacitor-media-session@^9.0.0
npx cap sync
```

Capacitor 9 needs Node.js 24+, iOS 16+ (Xcode 27) and Android minSdk 26 / compileSdk 37. Follow the official [Capacitor 9 update guide](https://capacitorjs.com/docs/updating/9-0) for the app side changes.

No plugin API was removed: the JavaScript API of v9 is the same as v8.

<!-- capgo-related-plugins:start -->
## Related Capgo Plugins

### Need more features? Full-suite Capgo plugins

This plugin is a focused, lightweight package. If you need a broader native feature set in one plugin:

- [`@capgo/capacitor-native-audio`](https://github.com/Cap-go/capacitor-native-audio) ([docs](https://capgo.app/docs/plugins/native-audio/)) — Need more than OS lockscreen, Control Center, and Android notification media controls, metadata, and playback position state? `@capgo/capacitor-native-audio` includes this plus Full native audio playback engine, asset preloading, queue management, and audio routing.
<!-- capgo-related-plugins:end -->

<a id="api"></a>
## Capacitor Media Session plugin API

<docgen-index>

* [`setMetadata(...)`](#setmetadata)
* [`setPlaybackState(...)`](#setplaybackstate)
* [`setActionHandler(...)`](#setactionhandler)
* [`setPositionState(...)`](#setpositionstate)
* [`getPluginVersion()`](#getpluginversion)
* [`getDiagnosticState()`](#getdiagnosticstate)
* [Interfaces](#interfaces)
* [Type Aliases](#type-aliases)

</docgen-index>

<docgen-api>
<!--Update the source file JSDoc comments and rerun docgen to update the docs below-->

### setMetadata(...)

```typescript
setMetadata(options: MetadataOptions) => Promise<void>
```

Sets metadata of the currently playing media.
Replaces title, artist, album and artwork on each call. Omitted fields are cleared.

| Param         | Type                                                        |
| ------------- | ----------------------------------------------------------- |
| **`options`** | <code><a href="#metadataoptions">MetadataOptions</a></code> |

--------------------


### setPlaybackState(...)

```typescript
setPlaybackState(options: PlaybackStateOptions) => Promise<void>
```

Updates the playback state of the media session.

| Param         | Type                                                                  |
| ------------- | --------------------------------------------------------------------- |
| **`options`** | <code><a href="#playbackstateoptions">PlaybackStateOptions</a></code> |

--------------------


### setActionHandler(...)

```typescript
setActionHandler(options: ActionHandlerOptions, handler: ActionHandler | null) => Promise<void>
```

Registers a handler for a media session action.
Replaces any prior handler for the same action. Pass null to remove it.

| Param         | Type                                                                  |
| ------------- | --------------------------------------------------------------------- |
| **`options`** | <code><a href="#actionhandleroptions">ActionHandlerOptions</a></code> |
| **`handler`** | <code><a href="#actionhandler">ActionHandler</a> \| null</code>       |

--------------------


### setPositionState(...)

```typescript
setPositionState(options: PositionStateOptions) => Promise<void>
```

Updates position state for the active media session.

| Param         | Type                                                                  |
| ------------- | --------------------------------------------------------------------- |
| **`options`** | <code><a href="#positionstateoptions">PositionStateOptions</a></code> |

--------------------


### getPluginVersion()

```typescript
getPluginVersion() => Promise<{ version: string; }>
```

Get the native Capacitor plugin version

**Returns:** <code>Promise&lt;{ version: string; }&gt;</code>

--------------------


### getDiagnosticState()

```typescript
getDiagnosticState() => Promise<DiagnosticState>
```

Android diagnostics for integration tests. Other platforms return a zero guard count.

**Returns:** <code>Promise&lt;<a href="#diagnosticstate">DiagnosticState</a>&gt;</code>

--------------------


### Interfaces


#### MetadataOptions

| Prop          | Type                      |
| ------------- | ------------------------- |
| **`album`**   | <code>string</code>       |
| **`artist`**  | <code>string</code>       |
| **`artwork`** | <code>MediaImage[]</code> |
| **`title`**   | <code>string</code>       |


#### MediaImage

| Prop        | Type                |
| ----------- | ------------------- |
| **`src`**   | <code>string</code> |
| **`sizes`** | <code>string</code> |
| **`type`**  | <code>string</code> |


#### PlaybackStateOptions

| Prop                | Type                                                                            |
| ------------------- | ------------------------------------------------------------------------------- |
| **`playbackState`** | <code><a href="#mediasessionplaybackstate">MediaSessionPlaybackState</a></code> |


#### ActionHandlerOptions

| Prop         | Type                                                              |
| ------------ | ----------------------------------------------------------------- |
| **`action`** | <code><a href="#mediasessionaction">MediaSessionAction</a></code> |


#### ActionDetails

| Prop           | Type                                                              |
| -------------- | ----------------------------------------------------------------- |
| **`action`**   | <code><a href="#mediasessionaction">MediaSessionAction</a></code> |
| **`seekTime`** | <code>number \| null</code>                                       |


#### PositionStateOptions

| Prop               | Type                |
| ------------------ | ------------------- |
| **`duration`**     | <code>number</code> |
| **`playbackRate`** | <code>number</code> |
| **`position`**     | <code>number</code> |


#### DiagnosticState

| Prop                                | Type                 | Description                                                                                  |
| ----------------------------------- | -------------------- | -------------------------------------------------------------------------------------------- |
| **`orphanMediaButtonGuardCount`**   | <code>number</code>  |                                                                                              |
| **`setActionHandlerHonorsEnabled`** | <code>boolean</code> | True when native setActionHandler honors `enabled: false` (plugin builds that ship this PR). |


### Type Aliases


#### MediaSessionPlaybackState

<code>'none' | 'paused' | 'playing'</code>


#### MediaSessionAction

<code>'play' | 'pause' | 'seekbackward' | 'seekforward' | 'previoustrack' | 'nexttrack' | 'seekto' | 'stop'</code>


#### ActionHandler

<code>(details: <a href="#actiondetails">ActionDetails</a>): void</code>

</docgen-api>

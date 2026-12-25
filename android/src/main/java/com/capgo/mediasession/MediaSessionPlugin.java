package com.capgo.mediasession;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.IBinder;
import android.support.v4.media.session.PlaybackStateCompat;
import android.util.Base64;
import android.util.Log;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(name = "MediaSession")
public class MediaSessionPlugin extends Plugin {

    private final String pluginVersion = "9.0.4";

    private static final String TAG = "CapgoMediaSession";

    // Used only by this plugin's JS wrapper, so handler calls do not reach an app's own actionHandler listener.
    private static final String HANDLER_EVENT = "capgoActionHandler";
    private static final String LISTENER_EVENT = "actionHandler";

    private boolean startServiceOnlyDuringPlayback = true;

    private String title = "";
    private String artist = "";
    private String album = "";
    private Bitmap artwork;
    private String playbackState = "none";
    private double duration = 0.0;
    private double position = 0.0;
    private double playbackRate = 1.0;

    private final Map<String, PluginCall> listenerCalls = new HashMap<>();
    private long listenerGeneration;
    private long actionListenerGeneration;
    // Navigations whose previous page may still have calls waiting on the plugin thread.
    private int pendingNavigations;
    // The event that receives each registered action. It is chosen at registration and stays until the action is cleared.
    private final Map<String, String> actionHandlers = new ConcurrentHashMap<>();
    private final Map<String, PluginCall> callbackActionHandlers = new ConcurrentHashMap<>();

    private MediaSessionService service;

    private boolean mediaServiceStartRequested = false;

    private int mediaServiceBindToken = 0;

    private ServiceConnection serviceConnection;

    private ServiceConnection createServiceConnection(final int bindGeneration) {
        return new ServiceConnection() {
            @Override
            public void onServiceConnected(ComponentName componentName, IBinder binder) {
                Context context = getContext();
                if (!mediaServiceStartRequested || bindGeneration != mediaServiceBindToken) {
                    if (context != null) {
                        try {
                            context.unbindService(this);
                        } catch (IllegalArgumentException ex) {
                            Log.w(TAG, "Stale service bind already released", ex);
                        }
                    }
                    return;
                }

                mediaServiceStartRequested = false;
                MediaSessionService.LocalBinder localBinder = (MediaSessionService.LocalBinder) binder;
                service = localBinder.getService();
                if (getActivity() == null) {
                    return;
                }
                Intent launchIntent = new Intent(getActivity(), getActivity().getClass());
                service.connectAndInitialize(MediaSessionPlugin.this, launchIntent);
                updateServiceMetadata();
                updateServicePlaybackState();
                updateServicePositionState();
            }

            @Override
            public void onServiceDisconnected(ComponentName componentName) {
                Log.d(TAG, "Disconnected from MediaSessionService");
                service = null;
                mediaServiceStartRequested = false;
            }
        };
    }

    private void unbindServiceConnection() {
        Context context = getContext();
        if (context == null || serviceConnection == null) {
            return;
        }

        try {
            context.unbindService(serviceConnection);
        } catch (IllegalArgumentException ex) {
            Log.w(TAG, "Service already unbound", ex);
        }
        serviceConnection = null;
    }

    @Override
    public void load() {
        super.load();

        String foregroundServiceConfig = getConfig().getString("foregroundService", "");
        if ("always".equals(foregroundServiceConfig)) {
            startServiceOnlyDuringPlayback = false;
        }

        if (!startServiceOnlyDuringPlayback) {
            startMediaService();
        }
    }

    @Override
    protected void handleOnStop() {
        super.handleOnStop();

        if (startServiceOnlyDuringPlayback && service != null && !isPlaybackActive()) {
            stopMediaService();
        }
    }

    private void startMediaService() {
        Context context = getContext();
        if (context == null || getActivity() == null) {
            return;
        }

        Intent intent = new Intent(context, MediaSessionService.class);
        final int bindGeneration = ++mediaServiceBindToken;
        unbindServiceConnection();
        serviceConnection = createServiceConnection(bindGeneration);
        mediaServiceStartRequested = true;
        ContextCompat.startForegroundService(context, intent);
        context.bindService(intent, serviceConnection, Context.BIND_AUTO_CREATE);
    }

    private void stopMediaService() {
        if (service != null) {
            unbindServiceConnection();
            service = null;
        }

        mediaServiceStartRequested = false;
    }

    private void stopPendingMediaServiceStart() {
        Context context = getContext();
        if (context == null) {
            return;
        }

        mediaServiceBindToken++;
        mediaServiceStartRequested = false;
        unbindServiceConnection();

        Intent intent = new Intent(context, MediaSessionService.class);
        context.stopService(intent);
    }

    private boolean isPlaybackActive() {
        return "playing".equals(playbackState) || "paused".equals(playbackState);
    }

    private void updateServiceMetadata() {
        if (service == null) {
            return;
        }
        service.setTitle(title);
        service.setArtist(artist);
        service.setAlbum(album);
        service.setArtwork(artwork);
        service.update();
    }

    private void updateServicePlaybackState() {
        if (service == null) {
            return;
        }

        if ("playing".equals(playbackState)) {
            service.setPlaybackState(PlaybackStateCompat.STATE_PLAYING);
        } else if ("paused".equals(playbackState)) {
            service.setPlaybackState(PlaybackStateCompat.STATE_PAUSED);
        } else {
            service.setPlaybackState(PlaybackStateCompat.STATE_NONE);
        }
        service.update();
    }

    private void updateServicePositionState() {
        if (service == null) {
            return;
        }

        service.setDuration(Math.round(duration * 1000));
        service.setPosition(Math.round(position * 1000));
        float playbackSpeed = playbackRate == 0.0 ? 1.0F : (float) playbackRate;
        service.setPlaybackSpeed(playbackSpeed);
        service.update();
    }

    private Bitmap urlToBitmap(String url) throws IOException {
        if (url == null || url.isEmpty()) {
            return null;
        }

        boolean blobUrl = url.startsWith("blob:");
        if (blobUrl) {
            Log.i(TAG, "Blob URLs are not supported for media artwork");
            return null;
        }

        boolean httpUrl = url.startsWith("http");
        if (httpUrl) {
            HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setDoInput(true);
            connection.connect();
            try (InputStream inputStream = connection.getInputStream()) {
                return BitmapFactory.decodeStream(inputStream);
            }
        }

        int base64Index = url.indexOf(";base64,");
        if (base64Index != -1) {
            String base64Data = url.substring(base64Index + 8);
            byte[] decoded = Base64.decode(base64Data, Base64.DEFAULT);
            return BitmapFactory.decodeByteArray(decoded, 0, decoded.length);
        }

        return null;
    }

    @PluginMethod
    public void setMetadata(PluginCall call) {
        title = call.getString("title", title);
        artist = call.getString("artist", artist);
        album = call.getString("album", album);

        try {
            JSArray artworkArray = call.getArray("artwork");
            if (artworkArray != null) {
                List<JSONObject> artworkList = artworkArray.toList();
                for (JSONObject artworkJson : artworkList) {
                    String src = artworkJson.optString("src", null);
                    if (src != null) {
                        artwork = urlToBitmap(src);
                        break;
                    }
                }
            }
        } catch (JSONException | IOException ex) {
            Log.w(TAG, "Unable to parse artwork", ex);
        }

        updateServiceMetadata();
        call.resolve();
    }

    @PluginMethod
    public void setPlaybackState(PluginCall call) {
        playbackState = call.getString("playbackState", playbackState);

        boolean playbackActive = isPlaybackActive();
        if (startServiceOnlyDuringPlayback && service == null && playbackActive) {
            startMediaService();
        } else if (startServiceOnlyDuringPlayback && !playbackActive) {
            if (service != null) {
                stopMediaService();
            } else if (mediaServiceStartRequested) {
                stopPendingMediaServiceStart();
            }
        } else {
            updateServicePlaybackState();
        }

        call.resolve();
    }

    @PluginMethod
    public void setPositionState(PluginCall call) {
        duration = call.getDouble("duration", duration);
        position = call.getDouble("position", position);
        playbackRate = call.getFloat("playbackRate", (float) playbackRate);

        updateServicePositionState();
        call.resolve();
    }

    @PluginMethod(returnType = PluginMethod.RETURN_CALLBACK)
    public void setActionHandler(PluginCall call) {
        String action = call.getString("action");
        if (action == null) {
            call.reject("action is required");
            return;
        }

        JSObject options = call.getData();
        boolean hasEnabledOption = options.has("enabled");
        boolean enabled = call.getBoolean("enabled", true);
        boolean legacyNullHandlerRemoval = !hasEnabledOption && PluginCall.CALLBACK_ID_DANGLING.equals(call.getCallbackId());

        boolean register = enabled && !legacyNullHandlerRemoval;
        if (register) {
            call.setKeepAlive(true);
        }
        // Validate after setKeepAlive so a reset during callback preparation also wins.
        synchronized (this) {
            if (requestedGeneration(options) != listenerGeneration) {
                call.setKeepAlive(false);
                if (!PluginCall.CALLBACK_ID_DANGLING.equals(call.getCallbackId())) {
                    call.reject("Stale media session callback generation");
                }
                return;
            }
            if (register) {
                enableAction(action);
                PluginCall previous = callbackActionHandlers.put(action, call);
                if (previous != null && previous != call) {
                    previous.release(getBridge());
                }
            } else {
                clearActionHandler(action);
                resolveCallIfTracked(call);
            }
            updateServiceActionsIfNeeded();
        }
    }

    /**
     * JS released before generations existed sends no stamp. Every page load resets the bridge, so
     * such a call belongs to the current page unless it was already queued when that page started.
     */
    private long requestedGeneration(JSObject options) {
        if (options.has("expectedGeneration")) {
            return options.optLong("expectedGeneration", 0);
        }
        return pendingNavigations == 0 ? listenerGeneration : 0;
    }

    private boolean hasActionListeners() {
        return hasListeners(HANDLER_EVENT) || hasListeners(LISTENER_EVENT);
    }

    @Override
    @PluginMethod(returnType = PluginMethod.RETURN_NONE)
    public synchronized void addListener(PluginCall call) {
        String event = call.getString("eventName");
        if (HANDLER_EVENT.equals(event) || LISTENER_EVENT.equals(event)) {
            actionListenerGeneration = listenerGeneration;
        }
        super.addListener(call);
        listenerCalls.put(call.getCallbackId(), call);
    }

    @Override
    @PluginMethod(returnType = PluginMethod.RETURN_NONE)
    public synchronized void removeListener(PluginCall call) {
        if (HANDLER_EVENT.equals(call.getString("eventName")) && actionHandlers.containsValue(HANDLER_EVENT)) {
            // Still the receiver of a registered action. The next reset removes and releases it.
            return;
        }
        super.removeListener(call);
        listenerCalls.remove(call.getString("callbackId"));
    }

    @PluginMethod
    public synchronized void setActionHandlerListener(PluginCall call) {
        String action = call.getString("action");
        if (action == null) {
            call.reject("action is required");
            return;
        }

        long expected = requestedGeneration(call.getData());
        // Only stamped callers install their listener first and retry when it is stale.
        long installed = call.getData().has("expectedGeneration") ? actionListenerGeneration : expected;
        JSObject result = new JSObject();
        result.put("generation", Math.min(expected, installed));
        result.put("resetGeneration", listenerGeneration);
        if (expected != listenerGeneration || installed != listenerGeneration) {
            call.resolve(result);
            return;
        }
        if (call.getBoolean("enabled", true)) {
            enableAction(action);
            releaseActionCallback(action);
        } else {
            clearActionHandler(action);
        }
        call.resolve(result);
        updateServiceActionsIfNeeded();
    }

    /**
     * Called before public bulk removal. Capacitor's JS drops listener callbacks as soon as it posts
     * their removal, so the actions must be cleared while those callbacks can still receive a press.
     */
    @PluginMethod
    public synchronized void clearActionHandlers(PluginCall call) {
        clearActionHandlers();
        call.resolve();
        updateServiceActionsIfNeeded();
    }

    private void clearActionHandlers() {
        actionHandlers.clear();
        for (PluginCall callback : callbackActionHandlers.values()) {
            callback.release(getBridge());
        }
        callbackActionHandlers.clear();
    }

    private void enableAction(String action) {
        actionHandlers.put(action, hasListeners(HANDLER_EVENT) ? HANDLER_EVENT : LISTENER_EVENT);
    }

    private void clearActionHandler(String action) {
        actionHandlers.remove(action);
        releaseActionCallback(action);
    }

    private void releaseActionCallback(String action) {
        PluginCall callback = callbackActionHandlers.remove(action);
        if (callback != null) {
            callback.release(getBridge());
        }
    }

    private void resolveCallIfTracked(PluginCall call) {
        if (call != null && !PluginCall.CALLBACK_ID_DANGLING.equals(call.getCallbackId())) {
            call.resolve();
        }
    }

    private void updateServiceActionsIfNeeded() {
        if (service != null) {
            service.updatePossibleActions();
        }
    }

    @Override
    @PluginMethod
    public synchronized void removeAllListeners(PluginCall call) {
        // Bridge.reset clears saved calls itself. Public removal only clears event listeners.
        if (getBridge() != null) {
            for (PluginCall listener : listenerCalls.values()) {
                listener.release(getBridge());
            }
        }
        resetListeners();
        call.resolve();
    }

    /** Capacitor calls this on every navigation, including the first page load. */
    @Override
    public synchronized void removeAllListeners() {
        resetListeners();
        pendingNavigations++;
        if (getBridge() != null) {
            // Plugin calls share this queue. Calls from the previous page run before this marker.
            getBridge().execute(() -> {
                synchronized (this) {
                    pendingNavigations--;
                }
            });
        }
    }

    private void resetListeners() {
        boolean removed = hasActionListeners();
        super.removeAllListeners();
        for (PluginCall listener : listenerCalls.values()) {
            // Capacitor saves a call after addListener returns. Do not let it save a removed listener.
            listener.setKeepAlive(false);
        }
        listenerCalls.clear();
        listenerGeneration++;
        clearActionHandlers();
        if (removed && getBridge() != null) {
            JSObject data = new JSObject();
            data.put("generation", listenerGeneration);
            getBridge().triggerWindowJSEvent("capgoMediaSessionListenersRemoved", data.toString());
        }
        updateServiceActionsIfNeeded();
    }

    public boolean hasActionHandler(String action) {
        return actionHandlers.containsKey(action);
    }

    public void actionCallback(String action) {
        actionCallback(action, new JSObject());
    }

    /** The service calls this on main. A reset runs before or after the whole delivery, never inside it. */
    public synchronized void actionCallback(String action, JSObject data) {
        if (!hasActionHandler(action)) {
            Log.d(TAG, "No handler for action " + action);
            return;
        }
        data.put("action", action);
        PluginCall callback = callbackActionHandlers.get(action);
        if (callback != null && !PluginCall.CALLBACK_ID_DANGLING.equals(callback.getCallbackId())) {
            callback.resolve(data);
            return;
        }
        String receiver = actionHandlers.get(action);
        if (hasListeners(receiver)) {
            notifyListeners(receiver, data);
            return;
        }
        Log.d(TAG, "No delivery path for action " + action);
    }

    @PluginMethod
    public void getPluginVersion(final PluginCall call) {
        try {
            final JSObject ret = new JSObject();
            ret.put("version", this.pluginVersion);
            call.resolve(ret);
        } catch (final Exception e) {
            call.reject("Could not get plugin version", e);
        }
    }

    @PluginMethod
    public void getDiagnosticState(final PluginCall call) {
        try {
            final JSObject ret = new JSObject();
            ret.put("orphanMediaButtonGuardCount", MediaSessionService.getOrphanMediaButtonGuardCount());
            call.resolve(ret);
        } catch (final Exception e) {
            call.reject("Could not get diagnostic state", e);
        }
    }
}

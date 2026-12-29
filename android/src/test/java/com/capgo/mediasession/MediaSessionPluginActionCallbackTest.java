package com.capgo.mediasession;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import java.util.concurrent.CompletableFuture;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(manifest = Config.NONE, sdk = 34)
public class MediaSessionPluginActionCallbackTest {

    private static final class NotifyingMediaSessionPlugin extends MediaSessionPlugin {

        private int actionHandlerNotificationCount;

        @Override
        public void notifyListeners(String eventName, JSObject data) {
            if ("actionHandler".equals(eventName)) {
                actionHandlerNotificationCount++;
            }
            super.notifyListeners(eventName, data);
        }

        int getActionHandlerNotificationCount() {
            return actionHandlerNotificationCount;
        }
    }

    private PluginCall actionListener() {
        JSObject options = new JSObject();
        options.put("eventName", "actionHandler");
        return spy(MediaSessionPluginTestCalls.callbackActionCall("event-listener", options));
    }

    private PluginCall addActionListener(MediaSessionPlugin plugin) {
        PluginCall listener = actionListener();
        plugin.addListener(listener);
        return listener;
    }

    @Test
    public void listenerInstalledDuringResetSurvivesOrReportsStale() {
        class InterleavedPlugin extends MediaSessionPlugin {

            PluginCall installed;

            @Override
            protected boolean hasListeners(String event) {
                boolean hadListeners = super.hasListeners(event);
                if (installed == null) {
                    installed = addActionListener(this);
                }
                return hadListeners;
            }
        }
        InterleavedPlugin plugin = new InterleavedPlugin();
        plugin.setBridge(mock(Bridge.class));
        plugin.removeAllListeners();
        JSObject options = new JSObject();
        options.put("action", "play");
        PluginCall call = spy(MediaSessionPluginTestCalls.listenerCall(options));
        plugin.setActionHandlerListener(call);
        org.mockito.ArgumentCaptor<JSObject> result = org.mockito.ArgumentCaptor.forClass(JSObject.class);
        verify(call).resolve(result.capture());
        JSObject stamp = result.getValue();
        plugin.actionCallback("play");
        if (stamp.getInteger("generation").equals(stamp.getInteger("resetGeneration"))) {
            verify(plugin.installed).resolve(any(JSObject.class));
        } else {
            assertTrue(stamp.getInteger("generation") < stamp.getInteger("resetGeneration"));
            verify(plugin.installed, never()).resolve(any(JSObject.class));
        }
    }

    /** Runs bridge calls and markers in posting order, like Capacitor's single plugin thread. */
    private static final class PluginThread {

        private final java.util.ArrayDeque<Runnable> queue = new java.util.ArrayDeque<>();
        final Bridge bridge = mock(Bridge.class);

        PluginThread() {
            doAnswer((invocation) -> queue.add(invocation.getArgument(0)))
                .when(bridge)
                .execute(any(Runnable.class));
        }

        void post(Runnable call) {
            queue.add(call);
        }

        void drain() {
            while (!queue.isEmpty()) {
                queue.remove().run();
            }
        }
    }

    /** Exactly what JS released before this change sends: no enabled flag and no generation. */
    private static PluginCall olderJsCall(String callbackId, String action) {
        JSObject options = new JSObject();
        options.put("action", action);
        return spy(MediaSessionPluginTestCalls.callbackActionCall(callbackId, options));
    }

    @Test
    public void olderJsRegistersOnFirstLoadAndAfterRollback() {
        PluginThread thread = new PluginThread();
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        plugin.setBridge(thread.bridge);
        // The first load, a reload, then a second navigation before the plugin thread catches up.
        for (int resets : new int[] { 1, 1, 2 }) {
            for (int i = 0; i < resets; i++) {
                plugin.removeAllListeners();
            }
            assertFalse(plugin.hasActionHandler("play"));
            PluginCall call = olderJsCall("page", "play");
            thread.post(() -> plugin.setActionHandler(call));
            thread.drain();
            assertTrue(plugin.hasActionHandler("play"));
            verify(call, never()).reject(any(String.class));
            JSObject event = new JSObject();
            plugin.actionCallback("play", event);
            verify(call).resolve(event);
        }
        PluginCall remove = olderJsCall(PluginCall.CALLBACK_ID_DANGLING, "play");
        plugin.setActionHandler(remove);
        assertFalse(plugin.hasActionHandler("play"));
    }

    @Test
    public void olderJsCallQueuedByPreviousPageStaysRejected() {
        PluginThread thread = new PluginThread();
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        plugin.setBridge(thread.bridge);
        PluginCall stale = olderJsCall("old-page", "pause");
        PluginCall current = olderJsCall("new-page", "play");
        thread.post(() -> plugin.setActionHandler(stale));
        plugin.removeAllListeners();
        thread.post(() -> plugin.setActionHandler(current));
        thread.drain();
        assertFalse(plugin.hasActionHandler("pause"));
        assertFalse(stale.isKeptAlive());
        verify(stale).reject("Stale media session callback generation");
        assertTrue(plugin.hasActionHandler("play"));
    }

    @Test
    public void olderJsRegistersAgainRightAfterItsOwnPublicRemoval() {
        PluginThread thread = new PluginThread();
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        plugin.setBridge(thread.bridge);
        PluginCall call = olderJsCall("page", "play");
        thread.post(() -> plugin.removeAllListeners(MediaSessionPluginTestCalls.listenerCall(new JSObject())));
        thread.post(() -> plugin.setActionHandler(call));
        thread.drain();
        assertTrue(plugin.hasActionHandler("play"));
    }

    @Test
    public void unstampedListenerRegistrationWorksBeforeItsListenerAfterNavigation() {
        PluginThread thread = new PluginThread();
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        plugin.setBridge(thread.bridge);
        plugin.removeAllListeners();
        thread.drain();
        JSObject options = new JSObject();
        options.put("action", "play");
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(options));
        PluginCall listener = addActionListener(plugin);
        JSObject event = new JSObject();
        plugin.actionCallback("play", event);
        verify(listener).resolve(event);
    }

    @Test
    public void handlerDeliveryDoesNotAlsoCallDirectListener() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        plugin.setBridge(mock(Bridge.class));
        PluginCall direct = addActionListener(plugin);
        JSObject options = new JSObject();
        options.put("eventName", "capgoActionHandler");
        PluginCall handler = spy(MediaSessionPluginTestCalls.callbackActionCall("handler-listener", options));
        plugin.addListener(handler);
        JSObject play = new JSObject();
        play.put("action", "play");
        play.put("expectedGeneration", 0);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(play));
        JSObject event = new JSObject();
        plugin.actionCallback("play", event);
        verify(handler).resolve(event);
        verify(direct, never()).resolve(any(JSObject.class));
    }

    private static PluginCall handlerListener(MediaSessionPlugin plugin, Bridge bridge) {
        JSObject options = new JSObject();
        options.put("eventName", "capgoActionHandler");
        PluginCall handler = spy(MediaSessionPluginTestCalls.callbackActionCall("handler-listener", options));
        plugin.addListener(handler);
        when(bridge.getSavedCall("handler-listener")).thenReturn(handler);
        return handler;
    }

    private static void register(MediaSessionPlugin plugin, String action) {
        JSObject options = new JSObject();
        options.put("action", action);
        options.put("expectedGeneration", 0);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(options));
        assertTrue(plugin.hasActionHandler(action));
    }

    @Test
    public void pressDuringBulkRemovalReachesStoredCallback() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        Bridge bridge = mock(Bridge.class);
        plugin.setBridge(bridge);
        PluginCall direct = addActionListener(plugin);
        PluginCall handler = handlerListener(plugin, bridge);
        register(plugin, "play");

        // Bulk removal in JS removes its own listener before it asks native to reset.
        JSObject remove = new JSObject();
        remove.put("eventName", "capgoActionHandler");
        remove.put("callbackId", "handler-listener");
        plugin.removeListener(MediaSessionPluginTestCalls.listenerCall(remove));
        JSObject during = new JSObject();
        plugin.actionCallback("play", during);
        verify(direct, never()).resolve(any(JSObject.class));
        verify(handler).resolve(during);

        plugin.removeAllListeners(MediaSessionPluginTestCalls.listenerCall(new JSObject()));
        assertFalse(plugin.hasActionHandler("play"));
        verify(bridge).releaseCall(handler);
        plugin.actionCallback("play", new JSObject());
        verify(handler).resolve(any(JSObject.class));
        verify(direct, never()).resolve(any(JSObject.class));
    }

    @Test
    public void registrationModeDecidesTheReceiver() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        Bridge bridge = mock(Bridge.class);
        plugin.setBridge(bridge);
        PluginCall direct = addActionListener(plugin);
        register(plugin, "play");
        PluginCall handler = handlerListener(plugin, bridge);
        register(plugin, "pause");
        JSObject play = new JSObject();
        plugin.actionCallback("play", play);
        JSObject pause = new JSObject();
        plugin.actionCallback("pause", pause);
        verify(direct).resolve(play);
        verify(direct, never()).resolve(pause);
        verify(handler).resolve(pause);
        verify(handler, never()).resolve(play);
    }

    @Test
    public void clearingActionsKeepsListenersAndReleasesCallbacks() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        Bridge bridge = mock(Bridge.class);
        plugin.setBridge(bridge);
        PluginCall handler = handlerListener(plugin, bridge);
        register(plugin, "play");
        PluginCall callback = olderJsCall("callback", "pause");
        plugin.setActionHandler(callback);
        PluginCall clear = spy(MediaSessionPluginTestCalls.listenerCall(new JSObject()));
        plugin.clearActionHandlers(clear);
        verify(clear).resolve();
        assertFalse(plugin.hasActionHandler("play"));
        assertFalse(plugin.hasActionHandler("pause"));
        verify(bridge).releaseCall(callback);
        verify(bridge, never()).releaseCall(handler);
        register(plugin, "play");
        JSObject event = new JSObject();
        plugin.actionCallback("play", event);
        verify(handler).resolve(event);
    }

    @Test
    public void handlerListenerAloneIsStampedAndSignalsReset() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        Bridge bridge = mock(Bridge.class);
        plugin.setBridge(bridge);
        plugin.removeAllListeners();
        JSObject options = new JSObject();
        options.put("eventName", "capgoActionHandler");
        plugin.addListener(MediaSessionPluginTestCalls.callbackActionCall("handler-listener", options));
        JSObject play = new JSObject();
        play.put("action", "play");
        play.put("expectedGeneration", 1);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(play));
        assertTrue(plugin.hasActionHandler("play"));
        plugin.removeAllListeners();
        verify(bridge).triggerWindowJSEvent("capgoMediaSessionListenersRemoved", "{\"generation\":2}");
    }

    @Test
    public void navigationBeforeCapacitorSavesListenerDoesNotLeaveItSaved() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        PluginCall listener = addActionListener(plugin);
        plugin.removeAllListeners();
        // Bridge.callPluginMethod saves the call after addListener returns only if it is kept alive.
        assertFalse(listener.isKeptAlive());
    }

    @Test
    public void unstampedOldListenerRegistrationCannotAdoptCurrentGeneration() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        JSObject options = new JSObject();
        options.put("action", "pause");
        PluginCall old = MediaSessionPluginTestCalls.listenerCall(options);
        plugin.removeAllListeners();
        addActionListener(plugin);
        plugin.setActionHandlerListener(old);
        assertFalse(plugin.hasActionHandler("pause"));
    }

    @Test
    public void unstampedCallbackCannotRegisterAfterReset() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        JSObject options = new JSObject();
        options.put("action", "play");
        PluginCall pending = MediaSessionPluginTestCalls.callbackActionCall("old-page", options);
        plugin.removeAllListeners();
        addActionListener(plugin);
        plugin.setActionHandler(pending);
        assertFalse(plugin.hasActionHandler("play"));
        assertFalse(pending.isKeptAlive());
    }

    @Test
    public void resetDuringKeepAlivePreventsCallbackInsertion() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        Bridge bridge = mock(Bridge.class);
        plugin.setBridge(bridge);
        JSObject options = new JSObject();
        options.put("action", "play");
        PluginCall pending = spy(MediaSessionPluginTestCalls.callbackActionCall("pending", options));
        doAnswer((invocation) -> {
            invocation.callRealMethod();
            plugin.removeAllListeners();
            return null;
        })
            .when(pending)
            .setKeepAlive(true);
        plugin.setActionHandler(pending);
        verify(pending).setKeepAlive(true);
        assertFalse(plugin.hasActionHandler("play"));
        assertFalse(pending.isKeptAlive());
        plugin.removeAllListeners();
        verify(bridge, never()).releaseCall(pending);
    }

    @Test
    public void publicRemovalReleasesSavedDirectListenerOnce() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        Bridge bridge = mock(Bridge.class);
        plugin.setBridge(bridge);
        PluginCall listener = addActionListener(plugin);
        bridge.saveCall(listener);
        assertTrue(listener.isKeptAlive());
        plugin.removeAllListeners(MediaSessionPluginTestCalls.listenerCall(new JSObject()));
        assertFalse(listener.isKeptAlive());
        plugin.removeAllListeners(MediaSessionPluginTestCalls.listenerCall(new JSObject()));
        verify(bridge).releaseCall(listener);
    }

    @Test
    public void individualRemovalRetiresListenerBeforeBulkRemoval() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        Bridge bridge = mock(Bridge.class);
        plugin.setBridge(bridge);
        PluginCall listener = addActionListener(plugin);
        org.mockito.Mockito.when(bridge.getSavedCall(listener.getCallbackId())).thenReturn(listener);
        JSObject remove = new JSObject();
        remove.put("eventName", "actionHandler");
        remove.put("callbackId", listener.getCallbackId());
        plugin.removeListener(MediaSessionPluginTestCalls.listenerCall(remove));
        verify(bridge).releaseCall(listener);
        plugin.removeAllListeners(MediaSessionPluginTestCalls.listenerCall(new JSObject()));
        verify(bridge).releaseCall(listener);
    }

    @Test
    public void queuedBeforeNavigationCannotInstallPlay() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        addActionListener(plugin);
        JSObject options = new JSObject();
        options.put("action", "play");
        options.put("expectedGeneration", 0);
        PluginCall pending = spy(MediaSessionPluginTestCalls.listenerCall(options));
        plugin.removeAllListeners();
        plugin.setActionHandlerListener(pending);
        assertFalse(plugin.hasActionHandler("play"));
        addActionListener(plugin);
        plugin.setActionHandlerListener(pending);
        assertFalse(plugin.hasActionHandler("play"));
        org.mockito.ArgumentCaptor<JSObject> results = org.mockito.ArgumentCaptor.forClass(JSObject.class);
        verify(pending, org.mockito.Mockito.times(2)).resolve(results.capture());
        for (JSObject result : results.getAllValues()) {
            assertEquals(0, result.getInteger("generation").intValue());
            assertEquals(1, result.getInteger("resetGeneration").intValue());
        }
    }

    @Test
    public void removeAllListenersIsExposedToBridge() throws NoSuchMethodException {
        assertTrue(MediaSessionPlugin.class.getMethod("removeAllListeners", PluginCall.class).isAnnotationPresent(PluginMethod.class));
    }

    @Test
    public void actionCallback_doesNotNotifyWhenHandlerRemoved() {
        NotifyingMediaSessionPlugin plugin = new NotifyingMediaSessionPlugin();

        PluginCall listener = addActionListener(plugin);
        JSObject enable = new JSObject();
        enable.put("action", "pause");
        enable.put("enabled", true);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(enable));

        JSObject disable = new JSObject();
        disable.put("action", "pause");
        disable.put("enabled", false);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(disable));

        assertFalse(plugin.hasActionHandler("pause"));
        plugin.actionCallback("pause", new JSObject());

        verify(listener, never()).resolve(any(JSObject.class));
        assertEquals(0, plugin.getActionHandlerNotificationCount());
    }

    @Test
    public void actionCallback_usesCallbackPathWhenListenerRegisteredForAnotherAction() {
        NotifyingMediaSessionPlugin plugin = new NotifyingMediaSessionPlugin();

        PluginCall listener = addActionListener(plugin);
        JSObject pauseEnable = new JSObject();
        pauseEnable.put("action", "pause");
        pauseEnable.put("enabled", true);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(pauseEnable));

        JSObject playEnable = new JSObject();
        playEnable.put("action", "play");
        playEnable.put("enabled", true);
        PluginCall callback = spy(MediaSessionPluginTestCalls.callbackActionCall("cb-play", playEnable));
        plugin.setActionHandler(callback);

        JSObject event = new JSObject();
        plugin.actionCallback("play", event);
        verify(callback).resolve(event);
        assertEquals("play", event.getString("action"));
        verify(listener, never()).resolve(any(JSObject.class));

        assertEquals(0, plugin.getActionHandlerNotificationCount());
        assertTrue(plugin.hasActionHandler("play"));
    }

    @Test
    public void resetDeliversPlayOnlyToNewListener() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        PluginCall oldListener = addActionListener(plugin);
        JSObject options = new JSObject();
        options.put("action", "play");
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(options));
        plugin.removeAllListeners(MediaSessionPluginTestCalls.listenerCall(new JSObject()));
        assertFalse(plugin.hasActionHandler("play"));

        PluginCall newListener = addActionListener(plugin);
        options.put("expectedGeneration", 1);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(options));
        JSObject event = new JSObject();
        plugin.actionCallback("play", event);
        verify(newListener).resolve(event);
        assertEquals("play", event.getString("action"));
        verify(oldListener, never()).resolve(any(JSObject.class));
    }

    @Test
    public void commandAdmittedBeforeResetDoesNotReachListenerAddedAfterIt() throws InterruptedException {
        class InterleavedPlugin extends MediaSessionPlugin {

            final PluginCall removal = MediaSessionPluginTestCalls.listenerCall(new JSObject());
            final PluginCall added = actionListener();
            Thread pluginThread;

            @Override
            public boolean hasActionHandler(String action) {
                boolean admitted = super.hasActionHandler(action);
                if (admitted && pluginThread == null) {
                    pluginThread = new Thread(() -> {
                        removeAllListeners(removal);
                        addListener(added);
                    });
                    pluginThread.start();
                    // Continue once the reset has either finished or has to wait for this delivery.
                    while (pluginThread.isAlive() && pluginThread.getState() != Thread.State.BLOCKED) {
                        Thread.onSpinWait();
                    }
                }
                return admitted;
            }
        }
        InterleavedPlugin plugin = new InterleavedPlugin();
        plugin.setBridge(mock(Bridge.class));
        PluginCall admitting = addActionListener(plugin);
        JSObject options = new JSObject();
        options.put("action", "play");
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(options));
        JSObject event = new JSObject();
        plugin.actionCallback("play", event);
        plugin.pluginThread.join();
        verify(plugin.added, never()).resolve(any(JSObject.class));
        verify(admitting).resolve(event);
        assertFalse(plugin.hasActionHandler("play"));
    }

    @Test
    public void bridgeResetSignalsListenerRemovalOnce() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        Bridge bridge = mock(Bridge.class);
        plugin.setBridge(bridge);
        addActionListener(plugin);
        plugin.removeAllListeners();
        plugin.removeAllListeners();
        verify(bridge).triggerWindowJSEvent("capgoMediaSessionListenersRemoved", "{\"generation\":1}");
        addActionListener(plugin);
        plugin.removeAllListeners();
        verify(bridge).triggerWindowJSEvent("capgoMediaSessionListenersRemoved", "{\"generation\":3}");
        verify(bridge, org.mockito.Mockito.times(3)).execute(any(Runnable.class));
        org.mockito.Mockito.verifyNoMoreInteractions(bridge);
    }

    @Test
    public void registrationReportsGenerationAtListenerInstallation() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        plugin.setBridge(mock(Bridge.class));
        addActionListener(plugin);
        plugin.removeAllListeners();
        addActionListener(plugin);
        plugin.removeAllListeners();
        JSObject options = new JSObject();
        options.put("action", "play");
        options.put("expectedGeneration", 2);
        PluginCall call = spy(MediaSessionPluginTestCalls.listenerCall(options));
        plugin.setActionHandlerListener(call);
        org.mockito.ArgumentCaptor<JSObject> result = org.mockito.ArgumentCaptor.forClass(JSObject.class);
        verify(call).resolve(result.capture());
        assertEquals(1, result.getValue().getInteger("generation").intValue());
        assertEquals(2, result.getValue().getInteger("resetGeneration").intValue());
    }

    @Test
    public void replacementKeepsPlayEnabledForConcurrentServiceRead() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        Bridge bridge = mock(Bridge.class);
        plugin.setBridge(bridge);
        JSObject options = new JSObject();
        options.put("action", "play");
        PluginCall callback = spy(MediaSessionPluginTestCalls.callbackActionCall("old", options));
        plugin.setActionHandler(callback);
        // Read from the service thread exactly where clear-then-put used to drop play.
        doAnswer((invocation) -> {
            assertTrue(CompletableFuture.supplyAsync(() -> plugin.hasActionHandler("play")).join());
            return invocation.callRealMethod();
        })
            .when(callback)
            .release(bridge);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(options));
        verify(callback).release(bridge);
    }

    @Test
    public void replacementAndResetReleaseSavedCallbacksOnce() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        Bridge bridge = mock(Bridge.class);
        plugin.setBridge(bridge);
        JSObject options = new JSObject();
        options.put("action", "play");
        PluginCall first = MediaSessionPluginTestCalls.callbackActionCall("first", options);
        PluginCall second = MediaSessionPluginTestCalls.callbackActionCall("second", options);
        plugin.setActionHandler(first);
        plugin.setActionHandler(second);
        verify(bridge).releaseCall(first);
        verify(bridge, never()).releaseCall(second);
        plugin.removeAllListeners();
        verify(bridge).releaseCall(second);
        verify(bridge).releaseCall(first);
    }

    @Test
    public void listenerReplacesCallbackForSameAction() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        Bridge bridge = mock(Bridge.class);
        plugin.setBridge(bridge);
        PluginCall listener = addActionListener(plugin);
        JSObject options = new JSObject();
        options.put("action", "play");
        PluginCall callback = spy(MediaSessionPluginTestCalls.callbackActionCall("cb-play", options));
        plugin.setActionHandler(callback);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(options));

        verify(bridge).releaseCall(callback);
        JSObject event = new JSObject();
        plugin.actionCallback("play", event);
        verify(listener).resolve(event);
        assertEquals("play", event.getString("action"));
        verify(callback, never()).resolve(any(JSObject.class));
    }
}

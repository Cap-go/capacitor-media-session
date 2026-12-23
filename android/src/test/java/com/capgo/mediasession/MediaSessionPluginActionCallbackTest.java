package com.capgo.mediasession;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.getcapacitor.JSObject;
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

    @Test
    public void actionCallback_doesNotNotifyWhenHandlerRemoved() {
        NotifyingMediaSessionPlugin plugin = new NotifyingMediaSessionPlugin();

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

        assertEquals(0, plugin.getActionHandlerNotificationCount());
    }

    @Test
    public void actionCallback_usesCallbackPathWhenListenerRegisteredForAnotherAction() {
        NotifyingMediaSessionPlugin plugin = new NotifyingMediaSessionPlugin();

        JSObject pauseEnable = new JSObject();
        pauseEnable.put("action", "pause");
        pauseEnable.put("enabled", true);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(pauseEnable));

        JSObject playEnable = new JSObject();
        playEnable.put("action", "play");
        playEnable.put("enabled", true);
        plugin.setActionHandler(MediaSessionPluginTestCalls.callbackActionCall("cb-play", playEnable));

        plugin.actionCallback("play", new JSObject());

        assertEquals(0, plugin.getActionHandlerNotificationCount());
        assertTrue(plugin.hasActionHandler("play"));
    }
}

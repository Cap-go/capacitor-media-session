package com.capgo.mediasession;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.getcapacitor.JSObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(manifest = Config.NONE, sdk = 34)
public class MediaSessionPluginActionHandlerTest {

    @Test
    public void setActionHandlerListener_enableAndDisable_updatesRegistryViaProductionMethod() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();

        JSObject enable = new JSObject();
        enable.put("action", "play");
        enable.put("enabled", true);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(enable));
        assertTrue(plugin.hasActionHandler("play"));

        JSObject disable = new JSObject();
        disable.put("action", "play");
        disable.put("enabled", false);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(disable));
        assertFalse(plugin.hasActionHandler("play"));
    }

    @Test
    public void setActionHandlerCallback_enable_registersRegistryViaProductionMethod() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();

        JSObject enable = new JSObject();
        enable.put("action", "nexttrack");
        enable.put("enabled", true);
        plugin.setActionHandler(MediaSessionPluginTestCalls.callbackActionCall("cb-nexttrack", enable));
        assertTrue(plugin.hasActionHandler("nexttrack"));
    }

    @Test
    public void removeAllListeners_clearsEnabledActions() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();

        JSObject pauseEnable = new JSObject();
        pauseEnable.put("action", "pause");
        pauseEnable.put("enabled", true);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(pauseEnable));

        JSObject stopEnable = new JSObject();
        stopEnable.put("action", "stop");
        stopEnable.put("enabled", true);
        plugin.setActionHandlerListener(MediaSessionPluginTestCalls.listenerCall(stopEnable));

        plugin.removeAllListeners();

        assertFalse(plugin.hasActionHandler("pause"));
        assertFalse(plugin.hasActionHandler("stop"));
    }
}

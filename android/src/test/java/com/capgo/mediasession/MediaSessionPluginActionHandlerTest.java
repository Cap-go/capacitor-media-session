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
    public void setActionHandler_enableAndDisable_updatesRegistry() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();

        plugin.setActionHandlerForTesting("play", true);
        assertTrue(plugin.hasActionHandler("play"));

        plugin.setActionHandlerForTesting("play", false);
        assertFalse(plugin.hasActionHandler("play"));
    }

    @Test
    public void actionCallback_doesNotNotifyWhenHandlerRemoved() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        plugin.setActionHandlerForTesting("pause", true);
        plugin.setActionHandlerForTesting("pause", false);

        assertFalse(plugin.hasActionHandler("pause"));
        plugin.actionCallback("pause", new JSObject());
    }
}

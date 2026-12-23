package com.capgo.mediasession;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class MediaSessionPluginActionHandlerTest {

    @Test
    public void setActionHandlerListener_enableAndDisable_updatesRegistry() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();

        plugin.setActionHandlerListenerForTesting("play", true);
        assertTrue(plugin.hasActionHandler("play"));

        plugin.setActionHandlerListenerForTesting("play", false);
        assertFalse(plugin.hasActionHandler("play"));
    }

    @Test
    public void removeAllListeners_clearsEnabledActions() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        plugin.setActionHandlerListenerForTesting("pause", true);
        plugin.setActionHandlerForTesting("stop", true);

        plugin.removeAllListeners();

        assertFalse(plugin.hasActionHandler("pause"));
        assertFalse(plugin.hasActionHandler("stop"));
    }
}

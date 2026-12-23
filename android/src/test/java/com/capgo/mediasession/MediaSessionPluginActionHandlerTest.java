package com.capgo.mediasession;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class MediaSessionPluginActionHandlerTest {

    @Test
    public void setActionHandler_enableAndDisable_updatesRegistry() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();

        plugin.setActionHandlerForTesting("play", true);
        assertTrue(plugin.hasActionHandler("play"));

        plugin.setActionHandlerForTesting("play", false);
        assertFalse(plugin.hasActionHandler("play"));

        plugin.setActionHandlerForTesting("pause", true);
        plugin.setActionHandlerForTesting("pause", false);
        assertFalse(plugin.hasActionHandler("pause"));
    }
}

package com.capgo.mediasession;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.CapConfig;
import com.getcapacitor.JSObject;
import com.getcapacitor.MessageHandler;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginResult;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(manifest = Config.NONE, sdk = 34)
public class MediaSessionPluginActionHandlerTest {

    private static final class NoOpMessageHandler extends MessageHandler {

        NoOpMessageHandler(Bridge bridge, WebView webView) {
            super(bridge, webView);
        }

        @Override
        public void sendResponseMessage(PluginCall call, PluginResult successResult, PluginResult errorResult) {
            // Tests assert registry behavior only.
        }
    }

    private static PluginCall listenerCall(JSObject data) {
        Bridge bridge = mock(Bridge.class);
        CapConfig config = mock(CapConfig.class);
        when(bridge.getConfig()).thenReturn(config);
        when(config.isUsingLegacyBridge()).thenReturn(true);
        WebView webView = new WebView(RuntimeEnvironment.getApplication());
        return new PluginCall(
            new NoOpMessageHandler(bridge, webView),
            "MediaSession",
            PluginCall.CALLBACK_ID_DANGLING,
            "setActionHandlerListener",
            data
        );
    }

    @Test
    public void setActionHandlerListener_enableAndDisable_updatesRegistryViaProductionMethod() {
        MediaSessionPlugin plugin = new MediaSessionPlugin();

        JSObject enable = new JSObject();
        enable.put("action", "play");
        enable.put("enabled", true);
        plugin.setActionHandlerListener(listenerCall(enable));
        assertTrue(plugin.hasActionHandler("play"));

        JSObject disable = new JSObject();
        disable.put("action", "play");
        disable.put("enabled", false);
        plugin.setActionHandlerListener(listenerCall(disable));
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

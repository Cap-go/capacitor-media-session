package com.capgo.mediasession;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.CapConfig;
import com.getcapacitor.JSObject;
import com.getcapacitor.MessageHandler;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginResult;
import org.robolectric.RuntimeEnvironment;

final class MediaSessionPluginTestCalls {

    private MediaSessionPluginTestCalls() {}

    static final class NoOpMessageHandler extends MessageHandler {

        NoOpMessageHandler(Bridge bridge, WebView webView) {
            super(bridge, webView);
        }

        @Override
        public void sendResponseMessage(PluginCall call, PluginResult successResult, PluginResult errorResult) {
            // Tests assert registry behavior only.
        }
    }

    private static NoOpMessageHandler messageHandler() {
        Bridge bridge = mock(Bridge.class);
        CapConfig config = mock(CapConfig.class);
        when(bridge.getConfig()).thenReturn(config);
        when(config.isUsingLegacyBridge()).thenReturn(true);
        WebView webView = new WebView(RuntimeEnvironment.getApplication());
        return new NoOpMessageHandler(bridge, webView);
    }

    static PluginCall listenerCall(JSObject data) {
        return new PluginCall(messageHandler(), "MediaSession", PluginCall.CALLBACK_ID_DANGLING, "setActionHandlerListener", data);
    }

    static PluginCall callbackActionCall(String callbackId, JSObject data) {
        return new PluginCall(messageHandler(), "MediaSession", callbackId, "setActionHandler", data);
    }
}

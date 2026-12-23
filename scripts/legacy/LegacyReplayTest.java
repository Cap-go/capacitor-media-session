package com.capgo.mediasession;

import static org.junit.Assert.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(manifest = Config.NONE, sdk = 34)
public class LegacyReplayTest {

    @Test
    public void nativeDeliveriesMatchBothProxyTraces() throws Exception {
        try (InputStream stream = getClass().getResourceAsStream("/replay.json")) {
            JSONObject traces = new JSONObject(new String(stream.readAllBytes(), StandardCharsets.UTF_8));
            replay(traces.getJSONArray("oldAndroid"));
            replay(traces.getJSONArray("newAndroid"));
        }
    }

    private void replay(JSONArray steps) throws Exception {
        MediaSessionPlugin plugin = new MediaSessionPlugin();
        Bridge bridge = mock(Bridge.class);
        plugin.setBridge(bridge);
        List<String> delivered = new ArrayList<>();
        Map<String, PluginCall> saved = new HashMap<>();
        assertEquals(8, steps.length());
        for (int i = 0; i < steps.length(); i++) {
            JSONObject step = steps.getJSONObject(i);
            JSONArray calls = step.getJSONArray("calls");
            if ("reset".equals(step.getString("step"))) plugin.removeAllListeners();
            for (int j = 0; j < calls.length(); j++) {
                JSONObject entry = calls.getJSONObject(j);
                JSObject data = new JSObject(entry.getJSONObject("options").toString());
                String id = entry.getString("callbackId");
                String method = entry.getString("methodName");
                PluginCall call = new PluginCall(null, "MediaSession", id, method, data) {
                    @Override
                    public void resolve(JSObject result) {
                        assertEquals("play", result.getString("action"));
                        delivered.add(id);
                    }

                    @Override
                    public void resolve() {}
                };
                switch (method) {
                    case "addListener":
                        plugin.addListener(call);
                        break;
                    case "setActionHandler":
                        plugin.setActionHandler(call);
                        break;
                    case "removeListener":
                        String removed = data.getString("callbackId");
                        when(bridge.getSavedCall(removed)).thenReturn(saved.remove(removed));
                        plugin.removeListener(call);
                        break;
                    case "removeAllListeners":
                        plugin.removeAllListeners(call);
                        break;
                    default:
                        throw new AssertionError(method);
                }
                if (call.isKeptAlive()) saved.put(id, call);
            }
            delivered.clear();
            plugin.actionCallback("play");
            assertEquals(step.getInt("deliveries"), delivered.size());
            assertEquals(step.getInt("deliveries") == 1, plugin.hasActionHandler("play"));
            if (!delivered.isEmpty()) assertEquals(step.getString("callbackId"), delivered.get(0));
        }
    }
}

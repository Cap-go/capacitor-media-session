package app.capgo.media.session;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.UiDevice;
import com.capgo.mediasession.MediaMetadataState;
import com.capgo.mediasession.MediaSessionPlugin;
import com.getcapacitor.Bridge;
import com.getcapacitor.PluginHandle;
import java.io.File;
import java.lang.reflect.Field;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class MediaSessionPr69ProofTest {

    private static final String LOCAL_ARTWORK_PREFIX = "data:image/png;base64,";

    private UiDevice device;

    @Before
    public void setUp() throws Exception {
        device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());
        device.wakeUp();
    }

    @After
    public void assertPr69ScreenshotsCaptured() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File[] screenshots = screenshotDir(context).listFiles((dir, name) -> name.endsWith(".png"));
        if (screenshots == null || screenshots.length == 0) {
            fail("PR69 proof did not capture screenshots in " + screenshotDir(context).getAbsolutePath());
        }
    }

    @Test
    public void handlerReplaceRemoveAndMetadataClearProof() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(proofLaunchIntent())) {
            waitForHarnessReady(scenario);
            assertProofStartupUsedLocalArtwork(scenario);
            takeScreenshot(scenario, "01-harness-ready.png");

            runJs(scenario, "window.__capgoPr69.prepareHandlerProof()");
            waitForOutcome(scenario, "PR69:handler:prepared", 30_000);
            takeScreenshot(scenario, "02-handler-prepared.png");

            triggerNativePlay(scenario);
            waitForPr69HandlerSecondCount(scenario, 1, 30_000);
            runJs(scenario, "window.__capgoPr69.verifyHandlerAfterPlay()");
            waitForOutcome(scenario, "PR69:handler:removed", 30_000);
            takeScreenshot(scenario, "03-handler-removed.png");

            triggerNativePlay(scenario);
            runJs(scenario, "window.__capgoPr69.finalizeHandlerProof()");
            waitForOutcome(scenario, "PR69:handler:success", 30_000);
            takeScreenshot(scenario, "04-handler-success.png");

            runJs(scenario, "window.__capgoPr69.populateMetadataProof()");
            waitForOutcome(scenario, "PR69:metadata:populated", 30_000);
            assertMetadataPopulated(scenario);
            runJs(scenario, "window.__capgoPr69.clearMetadataProof()");
            waitForOutcome(scenario, "PR69:metadata:prepared", 30_000);
            assertMetadataCleared(scenario);
            takeScreenshot(scenario, "05-metadata-cleared.png");
        }
    }

    /** Launches MainActivity in PR69 proof mode so startup never waits on the remote default artwork. */
    private Intent proofLaunchIntent() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        return new Intent(context, MainActivity.class).putExtra(MainActivity.EXTRA_PR69_PROOF, true);
    }

    private File screenshotDir(Context context) {
        return new File(context.getFilesDir(), "pr69-screenshots");
    }

    private void takeScreenshot(ActivityScenario<MainActivity> scenario, String fileName) throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File appDir = screenshotDir(context);
        appDir.mkdirs();
        File appTarget = new File(appDir, fileName);
        if (!device.takeScreenshot(appTarget)) {
            throw new AssertionError("Failed to capture screenshot " + fileName);
        }
        Thread.sleep(250);
    }

    private void waitForHarnessReady(ActivityScenario<MainActivity> scenario) throws Exception {
        long deadline = System.currentTimeMillis() + 120_000;
        while (System.currentTimeMillis() < deadline) {
            String text = readElementText(scenario, "e2e-harness-ready");
            if (text != null && text.contains("ready")) {
                return;
            }
            Thread.sleep(500);
        }
        throw new AssertionError("Harness did not become ready");
    }

    /**
     * Fails if readiness was reached through the remote default artwork: the page must have been loaded with the
     * proof query flag, and the artwork applied by bootstrap() must be the local data URL, not placehold.co.
     */
    private void assertProofStartupUsedLocalArtwork(ActivityScenario<MainActivity> scenario) throws Exception {
        String proofFlag = evaluateString(
            scenario,
            "(function(){return new URLSearchParams(window.location.search).get('pr69Proof')||'';})()"
        );
        assertEquals("Proof page was not loaded with the pr69Proof flag", "1", proofFlag);
        String artworkInput = evaluateString(
            scenario,
            "(function(){var el=document.getElementById('metadataArtwork');return el?el.value:'';})()"
        );
        assertTrue(
            "Bootstrap artwork is not the local data URL: " + artworkInput,
            artworkInput != null && artworkInput.startsWith(LOCAL_ARTWORK_PREFIX)
        );
        String artworkPreview = evaluateString(
            scenario,
            "(function(){var el=document.getElementById('artworkPreview');return el?el.getAttribute('src'):'';})()"
        );
        assertTrue(
            "Artwork preview is not the local data URL: " + artworkPreview,
            artworkPreview != null && artworkPreview.startsWith(LOCAL_ARTWORK_PREFIX)
        );
    }

    private String evaluateString(ActivityScenario<MainActivity> scenario, String script) throws Exception {
        AtomicReference<String> value = new AtomicReference<>();
        CountDownLatch latch = new CountDownLatch(1);
        scenario.onActivity(
            activity -> {
                WebView webView = activity.getBridge().getWebView();
                evaluateOnUiThread(webView, script, result -> {
                    value.set(stripQuotes(result));
                    latch.countDown();
                });
            }
        );
        assertTrue(latch.await(15, TimeUnit.SECONDS));
        return value.get();
    }

    private void waitForOutcome(ActivityScenario<MainActivity> scenario, String expected, long timeoutMs) throws Exception {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            String outcome = readElementText(scenario, "e2e-outcome-label");
            if (outcome != null && outcome.contains(expected)) {
                return;
            }
            if (outcome != null && (outcome.contains("error:") || outcome.contains("failed"))) {
                throw new AssertionError("Unexpected outcome: " + outcome);
            }
            Thread.sleep(400);
        }
        String outcome = readElementText(scenario, "e2e-outcome-label");
        throw new AssertionError("Timed out waiting for outcome " + expected + ", last=" + outcome);
    }

    private String readElementText(ActivityScenario<MainActivity> scenario, String elementId) throws Exception {
        AtomicReference<String> value = new AtomicReference<>();
        CountDownLatch latch = new CountDownLatch(1);
        scenario.onActivity(
            activity -> {
                WebView webView = activity.getBridge().getWebView();
                String script =
                    "(function(){var el=document.getElementById('" +
                    elementId +
                    "');return el?el.textContent:'';})()";
                evaluateOnUiThread(webView, script, result -> {
                    value.set(stripQuotes(result));
                    latch.countDown();
                });
            }
        );
        assertTrue(latch.await(15, TimeUnit.SECONDS));
        return value.get();
    }

    private void runJs(ActivityScenario<MainActivity> scenario, String expression) throws Exception {
        CountDownLatch latch = new CountDownLatch(1);
        scenario.onActivity(
            activity -> {
                WebView webView = activity.getBridge().getWebView();
                evaluateOnUiThread(webView, expression + ";", result -> latch.countDown());
            }
        );
        assertTrue(latch.await(15, TimeUnit.SECONDS));
    }

    private void triggerNativePlay(ActivityScenario<MainActivity> scenario) throws Exception {
        CountDownLatch latch = new CountDownLatch(1);
        scenario.onActivity(
            activity -> {
                MediaSessionPlugin plugin = getMediaSessionPlugin(activity.getBridge());
                assertNotNull(plugin);
                plugin.actionCallback("play");
                latch.countDown();
            }
        );
        assertTrue(latch.await(10, TimeUnit.SECONDS));
    }

    private void waitForPr69HandlerSecondCount(ActivityScenario<MainActivity> scenario, int minimum, long timeoutMs)
        throws Exception {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            String raw = readSessionStorageValue(scenario, "capgo-pr69:handler-second-count");
            if (raw != null) {
                try {
                    if (Integer.parseInt(raw.trim()) >= minimum) {
                        return;
                    }
                } catch (NumberFormatException ignored) {
                    // Keep polling.
                }
            }
            Thread.sleep(400);
        }
        String raw = readSessionStorageValue(scenario, "capgo-pr69:handler-second-count");
        throw new AssertionError("Timed out waiting for handler-second-count >= " + minimum + ", last=" + raw);
    }

    private String readSessionStorageValue(ActivityScenario<MainActivity> scenario, String key) throws Exception {
        AtomicReference<String> value = new AtomicReference<>();
        CountDownLatch latch = new CountDownLatch(1);
        scenario.onActivity(
            activity -> {
                WebView webView = activity.getBridge().getWebView();
                String script =
                    "(function(){try{return sessionStorage.getItem('" +
                    key +
                    "')||'';}catch(e){return '';}})()";
                evaluateOnUiThread(webView, script, result -> {
                    value.set(stripQuotes(result));
                    latch.countDown();
                });
            }
        );
        assertTrue(latch.await(15, TimeUnit.SECONDS));
        return value.get();
    }

    private void assertMetadataPopulated(ActivityScenario<MainActivity> scenario) throws Exception {
        AtomicReference<MediaMetadataState> metadata = new AtomicReference<>();
        CountDownLatch latch = new CountDownLatch(1);
        scenario.onActivity(
            activity -> {
                MediaSessionPlugin plugin = getMediaSessionPlugin(activity.getBridge());
                assertNotNull(plugin);
                metadata.set(readMetadataState(plugin));
                latch.countDown();
            }
        );
        assertTrue(latch.await(10, TimeUnit.SECONDS));
        MediaMetadataState state = metadata.get();
        assertNotNull(state);
        assertEquals("PR69 Metadata", state.getTitle());
        assertEquals("Clear Test", state.getArtist());
        assertEquals("Before", state.getAlbum());
        assertNotNull(state.getArtwork());
    }

    private void assertMetadataCleared(ActivityScenario<MainActivity> scenario) throws Exception {
        AtomicReference<MediaMetadataState> metadata = new AtomicReference<>();
        CountDownLatch latch = new CountDownLatch(1);
        scenario.onActivity(
            activity -> {
                MediaSessionPlugin plugin = getMediaSessionPlugin(activity.getBridge());
                assertNotNull(plugin);
                metadata.set(readMetadataState(plugin));
                latch.countDown();
            }
        );
        assertTrue(latch.await(10, TimeUnit.SECONDS));
        MediaMetadataState state = metadata.get();
        assertNotNull(state);
        assertEquals("", state.getTitle());
        assertEquals("", state.getArtist());
        assertEquals("", state.getAlbum());
        assertNull(state.getArtwork());
    }

    private MediaSessionPlugin getMediaSessionPlugin(Bridge bridge) {
        PluginHandle handle = bridge.getPlugin("MediaSession");
        if (handle == null || handle.getInstance() == null) {
            return null;
        }
        Object instance = handle.getInstance();
        if (instance instanceof MediaSessionPlugin) {
            return (MediaSessionPlugin) instance;
        }
        return null;
    }

    private MediaMetadataState readMetadataState(MediaSessionPlugin plugin) {
        try {
            Field field = MediaSessionPlugin.class.getDeclaredField("metadata");
            field.setAccessible(true);
            return (MediaMetadataState) field.get(plugin);
        } catch (ReflectiveOperationException ex) {
            throw new AssertionError(ex);
        }
    }

    private void evaluateOnUiThread(WebView webView, String script, ValueCallback<String> callback) {
        Handler handler = new Handler(Looper.getMainLooper());
        handler.post(() -> webView.evaluateJavascript(script, callback));
    }

    private String stripQuotes(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        if (trimmed.length() >= 2 && trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
            return trimmed.substring(1, trimmed.length() - 1);
        }
        return trimmed;
    }
}
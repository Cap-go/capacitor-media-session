package app.capgo.media.session;

import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** Set by the PR69 instrumentation test so the page starts without any network dependency. */
    public static final String EXTRA_PR69_PROOF = "app.capgo.media.session.PR69_PROOF";

    /** Query flag read by example.js before bootstrap() to swap the remote default artwork for a data URL. */
    private static final String PR69_PROOF_QUERY_PARAM = "pr69Proof";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        if (getIntent() != null && getIntent().getBooleanExtra(EXTRA_PR69_PROOF, false)) {
            loadPr69ProofPage();
        }
    }

    /**
     * Supersedes the initial load (still pending on the main thread) with the same app URL plus the proof
     * query flag, so example.js sees it before it runs bootstrap().
     */
    private void loadPr69ProofPage() {
        if (getBridge() == null || getBridge().getWebView() == null) {
            return;
        }
        WebView webView = getBridge().getWebView();
        Uri appUri = Uri.parse(getBridge().getAppUrl());
        Uri.Builder builder = appUri.buildUpon();
        String path = appUri.getPath();
        if (path == null || path.isEmpty()) {
            builder.path("/");
        }
        webView.loadUrl(builder.appendQueryParameter(PR69_PROOF_QUERY_PARAM, "1").build().toString());
    }
}

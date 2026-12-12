package dev.studev.worldnext.smoke;

import android.app.Activity;
import android.content.pm.PackageInfo;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.PixelCopy;
import android.view.View;
import android.view.WindowManager;
import android.webkit.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

public final class PreviewActivity extends Activity {
    private WebView page;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final StringBuilder errors = new StringBuilder();
    private String id;
    private String url;
    private String requested;
    private int attempts;
    private int previousLoaded = -1;
    private boolean terminal;

    @Override public void onCreate(Bundle bundle) {
        super.onCreate(bundle);
        id = getIntent().getStringExtra("camera");
        int port = getIntent().getIntExtra("port", -1);
        if (!("W1".equals(id) || "P4".equals(id)) || port < 1024 || port > 65535) {
            finish();
            return;
        }
        requested = "webgl2".equals(getIntent().getStringExtra("backend")) ? "webgl2" : "auto";
        url = "http://127.0.0.1:" + port + "/world/next/?camera=" + id +
            ("webgl2".equals(requested) ? "&backend=webgl2" : "");
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        page = new WebView(this);
        page.setSystemUiVisibility(View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
            View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        WebSettings settings = page.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        page.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return r.isForMainFrame() && !url.equals(r.getUrl().toString());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("http".equals(u.getScheme()) && "127.0.0.1".equals(u.getHost()) && u.getPort() == port &&
                    (!r.isForMainFrame() || url.equals(u.toString()))) return null;
                return new WebResourceResponse("text/plain","utf-8",new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) errors.append("Navigation failed: ").append(e.getErrorCode()).append("; ");
            }
        });
        page.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage m) {
                if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR && errors.length() < 1500)
                    errors.append(m.message()).append("; ");
                return true;
            }
        });
        setContentView(page);
        page.post(() -> { page.loadUrl(url); handler.postDelayed(this::poll, 600); });
    }

    private void poll() {
        if (terminal) return;
        String script =
            "(()=>{const r=document.querySelector('[data-world-next]'),c=r?.querySelector('canvas'),s=r?.querySelector('[data-status]');" +
            "if(r?.dataset.backend)c?.scrollIntoView({block:'center',behavior:'instant'});" +
            "return {backend:r?.dataset.backend||null,eye:r?.dataset.eye||null,viewMode:r?.dataset.viewMode||null," +
            "blocks:JSON.parse(r?.dataset.blocks||'null')," +
            "statusHidden:!!s?.hidden,secure:isSecureContext,visible:document.visibilityState," +
            "bufferWidth:c?.width||0,bufferHeight:c?.height||0,cssWidth:c?.clientWidth||0,cssHeight:c?.clientHeight||0," +
            "camera:new URL(location.href).searchParams.get('camera'),path:location.pathname,gpuApi:!!navigator.gpu}})()";
        page.evaluateJavascript(script, result -> {
            try {
                JSONObject r = "null".equals(result) ? new JSONObject() : new JSONObject(result);
                String backend = r.optString("backend","");
                boolean ok = ("webgpu".equals(backend) || "webgl2".equals(backend)) &&
                    r.optBoolean("secure") && r.optBoolean("statusHidden") &&
                    id.equals(r.optString("camera")) && "/world/next/".equals(r.optString("path")) &&
                    r.optInt("bufferWidth") > 0 && r.optInt("bufferHeight") > 0 &&
                    "walk".equals(r.optString("viewMode")) && "visible".equals(r.optString("visible")) &&
                    r.optString("eye","").split(",").length == 3;
                if (ok) for (String c : r.optString("eye").split(",")) ok &= Double.isFinite(Double.parseDouble(c));
                JSONObject blocks = r.optJSONObject("blocks");
                if (blocks != null) {
                    int loaded = blocks.optInt("loaded",-1);
                    ok = ok && blocks.optInt("failed",-1) == 0 && blocks.optInt("pending",-1) == 0 &&
                        previousLoaded == loaded && loaded >= 0;
                    previousLoaded = loaded;
                }
                if (!ok && ++attempts < 120 && errors.indexOf("World preview:") < 0) {
                    handler.postDelayed(this::poll, 600);
                    return;
                }
                terminal = true;
                PackageInfo provider = WebView.getCurrentWebViewPackage();
                r.put("loaded",ok).put("requested",requested)
                    .put("provider",provider.packageName).put("providerVersion",provider.versionName)
                    .put("androidApi",Build.VERSION.SDK_INT).put("model",Build.MODEL)
                    .put("emulator",true).put("consoleErrors",errors.toString());
                page.postVisualStateCallback(1, new WebView.VisualStateCallback() {
                    @Override public void onComplete(long request) {
                        page.postDelayed(() -> capture(r), 6000);
                    }
                });
            } catch (Exception fail) { throw new RuntimeException(fail); }
        });
    }

    private void capture(JSONObject result) {
        View view = getWindow().getDecorView();
        Bitmap bmp = Bitmap.createBitmap(view.getWidth(), view.getHeight(), Bitmap.Config.ARGB_8888);
        PixelCopy.request(getWindow(), bmp, code -> {
            try {
                if (code == PixelCopy.SUCCESS) {
                    try (OutputStream out = openFileOutput(id + ".png", MODE_PRIVATE)) {
                        bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
                    }
                }
                result.put("pixelCopyCode", code).put("consoleErrors",errors.toString());
                try (OutputStream out = openFileOutput(id + ".json", MODE_PRIVATE)) {
                    out.write((result.toString(2) + "\n").getBytes(StandardCharsets.UTF_8));
                }
            } catch (Exception fail) { throw new RuntimeException(fail); }
            finally { bmp.recycle(); }
        }, handler);
    }
}

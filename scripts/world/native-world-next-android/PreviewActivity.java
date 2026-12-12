package dev.studev.worldnext.smoke;

import android.app.Activity;
import android.content.pm.PackageInfo;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.Trace;
import android.view.Gravity;
import android.view.PixelCopy;
import android.view.View;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.Button;
import android.widget.FrameLayout;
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
    private boolean attribution, runningProbe, probeInvalid, shellActive;
    private boolean browserTraceOwned, worldTraceOpen, shellTraceOpen;
    private FrameLayout probeRoot;
    private static final int WORLD_MS = 2500, SHELL_MS = 2000;
    private static final String POSE = "document.querySelector('[data-world-next]')?.dataset.eye||null";

    @Override public void onCreate(Bundle bundle) {
        super.onCreate(bundle);
        attribution = getIntent().getBooleanExtra("attribution", false);
        if (attribution && Build.VERSION.SDK_INT < 31) {
            finish();
            return;
        }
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
        if (attribution) {
            probeRoot = new FrameLayout(this);
            probeRoot.addView(page, new FrameLayout.LayoutParams(-1, -1));
            setContentView(probeRoot);
        } else {
            setContentView(page);
        }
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
                    .put("provider",provider==null?null:provider.packageName).put("providerVersion",provider==null?null:provider.versionName)
                    .put("androidApi",Build.VERSION.SDK_INT).put("model",Build.MODEL)
                    .put("consoleErrors",errors.toString());
                if (!attribution) r.put("emulator",true);
                if (attribution) {
                    if (ok) armProbe(r);
                    else writeProbe(r.put("usable", false).put("reason", "world_not_ready").toString(2));
                    return;
                }
                page.postVisualStateCallback(1, new WebView.VisualStateCallback() {
                    @Override public void onComplete(long request) {
                        page.postDelayed(() -> capture(r), 6000);
                    }
                });
            } catch (Exception fail) { throw new RuntimeException(fail); }
        });
    }

    private static FrameLayout.LayoutParams corner(int width, int height) {
        return new FrameLayout.LayoutParams(width, height, Gravity.END | Gravity.TOP);
    }

    private void armProbe(JSONObject r) {
        Button armed = new Button(this);
        armed.setText("Start attribution");
        probeRoot.addView(armed, corner(-2, -2));
        armed.setOnClickListener(view -> {
            probeRoot.removeView(armed);
            deleteFile(id+"-attribution.json");
            deleteFile(id+"-browser.json");
            runningProbe = true;
            page.requestFocus();
            page.setOnTouchListener((v, event) -> true);
            // Exclude the button's removal/layout from the positive phase.
            handler.postDelayed(() -> worldPhase(r), 500);
            handler.postDelayed(() -> {
                if (!runningProbe) return;
                invalidateProbe(r, "phase_timed_out");
            },8500);
        });
    }

    private void maybeStartBrowserTrace(JSONObject r) throws Exception {
        if (!getIntent().getBooleanExtra("browserTrace", false)) return;
        TracingController tracing = TracingController.getInstance();
        if (tracing.isTracing()) {
            r.put("browserTrace", "skipped_existing_trace");
            return;
        }
        try {
            tracing.start(new TracingConfig.Builder()
                .addCategories(TracingConfig.CATEGORIES_RENDERING, TracingConfig.CATEGORIES_WEB_DEVELOPER)
                .addCategories("blink.user_timing", "viz")
                .setTracingMode(TracingConfig.RECORD_UNTIL_FULL).build());
            browserTraceOwned = true;
            r.put("browserTrace", "started");
        } catch (RuntimeException e) {
            r.put("browserTrace", "provider_rejected");
        }
    }

    private void stopBrowserTrace() {
        if (!browserTraceOwned) return;
        browserTraceOwned = false;
        try {
            FileOutputStream out = openFileOutput(id + "-browser.json", MODE_PRIVATE);
            boolean stopped = TracingController.getInstance().stop(out, getMainExecutor());
            if (!stopped) out.close();
        } catch (IOException | RuntimeException e) {
            android.util.Log.w("WorldAttribution", "Browser trace export failed", e);
        }
    }

    private static String motion(boolean start) {
        return "(()=>{const c=document.querySelector('[data-world-next] canvas');" +
            "if(!c)return null;performance.mark('wvattr."+(start?"world.begin":"world.end")+"');" +
            "c.dispatchEvent(new KeyboardEvent('"+(start?"keydown":"keyup")+"',{key:'w',code:'KeyW',bubbles:true,cancelable:true}));" +
            "return "+POSE+"})()";
    }

    private void worldPhase(JSONObject r) {
        if (!runningProbe) return;
        try {
            PackageInfo provider = WebView.getCurrentWebViewPackage();
            r.put("camera",id).put("requested",requested).put("androidApi",Build.VERSION.SDK_INT)
                .put("provider",provider==null?null:provider.packageName)
                .put("providerVersion",provider==null?null:provider.versionName)
                .put("physicalDeviceVerified",false)
                .put("hostTraceEnabledAtStart",Trace.isEnabled());
            maybeStartBrowserTrace(r);
            r.put("worldHostStartNs",SystemClock.elapsedRealtimeNanos());
            Trace.beginAsyncSection("wvattr.world",1);
            worldTraceOpen=true;
            page.evaluateJavascript(motion(true), before ->
                handler.postDelayed(() -> finishWorld(r,before),WORLD_MS));
        } catch (Exception e) { throw new RuntimeException(e); }
    }

    private void finishWorld(JSONObject r, String before) {
        if (!runningProbe) return;
        page.evaluateJavascript(motion(false), after -> {
            if (!runningProbe) return;
            closePhaseMarkers();
            try {
                r.put("worldHostEndNs",SystemClock.elapsedRealtimeNanos());
                org.json.JSONArray eyes = new org.json.JSONArray("["+before+","+after+"]");
                r.put("startEye",eyes.opt(0)).put("endEye",eyes.opt(1));
                double displacement = displacement(before,after);
                if (Double.isFinite(displacement)) r.put("walkDisplacementM",displacement);
                r.put("worldMoved",displacement>=0.05);
                // Change visibility outside either scored phase. This negative control
                // keeps the Activity alive but has no visible WebView scene.
                page.setVisibility(View.INVISIBLE);
                handler.postDelayed(() -> shellPhase(r),650);
            } catch (Exception e) { throw new RuntimeException(e); }
        });
    }

    private static double displacement(String first, String last) {
        try {
            org.json.JSONArray args = new org.json.JSONArray("["+first+","+last+"]");
            String[] a=args.getString(0).split(","), b=args.getString(1).split(",");
            return Math.hypot(Double.parseDouble(a[0])-Double.parseDouble(b[0]),
                              Double.parseDouble(a[2])-Double.parseDouble(b[2]));
        } catch (Exception missing) { return Double.NaN; }
    }

    private void shellPhase(JSONObject r) {
        if (!runningProbe) return;
        View chip = new View(this);
        probeRoot.addView(chip,corner(72,72));
        handler.postDelayed(() -> {
            if (!runningProbe) return;
            try { r.put("shellHostStartNs",SystemClock.elapsedRealtimeNanos()); }
            catch (Exception e) { throw new RuntimeException(e); }
            Trace.beginAsyncSection("wvattr.shell",2);
            shellTraceOpen=true;
            shellActive=true;
            chip.postOnAnimation(new Runnable() {
                int n;
                @Override public void run() {
                    if (!shellActive) return;
                    chip.setBackgroundColor((n++&1)==0?Color.rgb(47,61,76):Color.rgb(52,66,81));
                    chip.postOnAnimation(this);
                }
            });
            handler.postDelayed(() -> {
                if (!runningProbe) return;
                closePhaseMarkers();
                try {
                    r.put("shellHostEndNs",SystemClock.elapsedRealtimeNanos());
                    r.put("hostTraceEnabledAtEnd",Trace.isEnabled());
                    r.put("focusLost",probeInvalid).put("worldHiddenForShell",page.getVisibility()==View.INVISIBLE);
                    r.put("usable",!probeInvalid && r.optBoolean("worldMoved") &&
                        r.optBoolean("hostTraceEnabledAtStart") && r.optBoolean("hostTraceEnabledAtEnd"));
                    writeProbe(r.toString(2));
                } catch (Exception e) { throw new RuntimeException(e); }
                finally {
                    runningProbe=false;
                    stopBrowserTrace();
                }
            },SHELL_MS);
        },250);
    }

    private void writeProbe(String text) {
        try (OutputStream out = openFileOutput(id+"-attribution.json",MODE_PRIVATE)) {
            out.write((text+"\n").getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) { throw new RuntimeException(e); }
    }

    private void closePhaseMarkers() {
        shellActive=false;
        if (worldTraceOpen) {
            Trace.endAsyncSection("wvattr.world",1);
            worldTraceOpen=false;
        }
        if (shellTraceOpen) {
            Trace.endAsyncSection("wvattr.shell",2);
            shellTraceOpen=false;
        }
    }

    private void invalidateProbe(JSONObject r, String reason) {
        runningProbe=false;
        if (worldTraceOpen) page.evaluateJavascript(motion(false), ignored -> {});
        closePhaseMarkers();
        stopBrowserTrace();
        try { writeProbe(r.put("usable",false).put("reason",reason).toString(2)); }
        catch (Exception e) { throw new RuntimeException(e); }
    }

    @Override protected void onDestroy() {
        runningProbe=false;
        handler.removeCallbacksAndMessages(null);
        closePhaseMarkers();
        stopBrowserTrace();
        super.onDestroy();
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (runningProbe && !hasFocus) probeInvalid=true;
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

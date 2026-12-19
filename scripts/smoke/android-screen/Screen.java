import android.app.UiAutomation;
import android.graphics.Point;
import android.view.Display;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStreamReader;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.util.Base64;
import java.util.concurrent.TimeoutException;
import java.util.zip.GZIPOutputStream;

// Keep one accessibility connection. Each request restarts the quiet window,
// clears the cache and returns the full XML as one gzip/base64 line.
public class Screen {
    public static void main(String[] args) throws Exception {
        Class<?> wrapperClass = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
        Object wrapper = wrapperClass.getConstructor().newInstance();
        wrapperClass.getMethod("connect").invoke(wrapper);
        wrapperClass.getMethod("setCompressedLayoutHierarchy", boolean.class).invoke(wrapper, false);
        UiAutomation automation = (UiAutomation) wrapperClass.getMethod("getUiAutomation").invoke(wrapper);
        Class<?> dumper = Class.forName("com.android.uiautomator.core.AccessibilityNodeInfoDumper");
        Method dump = dumper.getMethod("dumpWindowToFile", AccessibilityNodeInfo.class, File.class, int.class, int.class, int.class);
        Class<?> displays = Class.forName("android.hardware.display.DisplayManagerGlobal");
        Object global = displays.getMethod("getInstance").invoke(null);
        Method realDisplay = displays.getMethod("getRealDisplay", int.class);
        java.lang.reflect.Field lastEvent = UiAutomation.class.getDeclaredField("mLastEventTimeMillis");
        lastEvent.setAccessible(true);
        File file = new File(args.length > 0 ? args[0] : "/data/local/tmp/screen.xml");
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        for (String line; (line = in.readLine()) != null; ) {
            String reply = "";
            try {
                lastEvent.setLong(automation, 0L);
                automation.waitForIdle(Long.parseLong(line.trim()), 10000L);
                automation.clearCache();
                AccessibilityNodeInfo root = automation.getRootInActiveWindow();
                if (root != null) {
                    Display display = (Display) realDisplay.invoke(global, 0);
                    Point size = new Point();
                    display.getRealSize(size);
                    dump.invoke(null, root, file, display.getRotation(), size.x, size.y);
                    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                    try (GZIPOutputStream packed = new GZIPOutputStream(bytes)) {
                        Files.copy(file.toPath(), packed);
                    }
                    reply = Base64.getEncoder().encodeToString(bytes.toByteArray());
                }
            } catch (TimeoutException e) {
                // A busy or absent window has no current snapshot.
            }
            System.out.println("xml:" + reply + ".");
            System.out.flush();
        }
        wrapperClass.getMethod("disconnect").invoke(wrapper);
    }
}

import android.app.UiAutomation;
import android.graphics.Point;
import android.view.Display;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.util.concurrent.TimeoutException;

// `uiautomator dump`, connected once: each request line (the quiet window in ms) gets the same idle wait and
// window XML, followed by a line holding only <<end>> (or ERROR: ... and <<end>>). A fresh dump process has an empty
// node cache and starts its quiet window at connection, so every request clears the cache and restarts the window:
// what is read is the app's current tree, after the same full second of quiet.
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
        System.out.println("<<ready>>");
        System.out.flush();
        for (String line; (line = in.readLine()) != null; ) {
            try {
                lastEvent.setLong(automation, 0L);
                automation.waitForIdle(Long.parseLong(line.trim()), 10000L);
                automation.clearCache();
                String xml = window(automation, dump, realDisplay, global, file);
                System.out.println(xml == null ? "ERROR: null root node" : xml);
            } catch (TimeoutException e) {
                System.out.println("ERROR: could not get idle state");
            }
            System.out.println("<<end>>");
            System.out.flush();
        }
        wrapperClass.getMethod("disconnect").invoke(wrapper);
    }

    private static String window(UiAutomation automation, Method dump, Method realDisplay, Object global, File file) throws Exception {
        AccessibilityNodeInfo root = automation.getRootInActiveWindow();
        if (root == null) return null;
        Display display = (Display) realDisplay.invoke(global, 0);
        Point size = new Point();
        display.getRealSize(size);
        dump.invoke(null, root, file, display.getRotation(), size.x, size.y);
        return new String(Files.readAllBytes(file.toPath()), "UTF-8").replace("\n", " ");
    }
}

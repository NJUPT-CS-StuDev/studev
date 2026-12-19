import android.app.UiAutomation;
import android.graphics.Point;
import android.os.Bundle;
import java.nio.charset.StandardCharsets;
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
        String expectedPackage = args.length > 1 ? args[1] : "";
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        for (String line; (line = in.readLine()) != null; ) {
            // Exercise the actual focused app field, like a paste. Long key-event sequences can be truncated by an IME.
            if (line.startsWith("field:")) {
                boolean set = false;
                if (line.length() < 12000) {
                    automation.clearCache();
                    AccessibilityNodeInfo focus = automation.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
                    if ((expectedPackage.equals("cn.studev") || expectedPackage.equals("cn.studev.debug")) &&
                            focus != null && focus.isEditable() && expectedPackage.equals(String.valueOf(focus.getPackageName()))) {
                        String text = new String(Base64.getDecoder().decode(line.substring(6)), StandardCharsets.UTF_8);
                        Bundle value = new Bundle();
                        value.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
                        set = focus.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, value);
                    }
                }
                System.out.println("field:" + set + ".");
                System.out.flush();
                continue;
            }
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

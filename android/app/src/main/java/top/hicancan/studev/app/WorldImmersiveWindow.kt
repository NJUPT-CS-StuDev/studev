package top.hicancan.studev.app

import android.content.pm.ActivityInfo
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.compose.LifecycleResumeEffect

/** Only the active game owns this window. Never change system settings or the web document. */
@Composable internal fun WorldImmersiveWindow() {
    val activity = LocalActivity.current ?: return
    val window = activity.window
    val controller = remember(window) {
        WindowCompat.getInsetsController(window, window.decorView)
    }
    val bars = WindowInsetsCompat.Type.systemBars()
    DisposableEffect(activity) {
        val previousBehavior = controller.systemBarsBehavior
        val orientation = activity.requestedOrientation
        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        onDispose {
            controller.systemBarsBehavior = previousBehavior
            controller.show(bars)
            if (!activity.isFinishing && !activity.isDestroyed)
                activity.requestedOrientation = orientation
        }
    }
    LifecycleResumeEffect(controller) {
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(bars)
        // Home and other apps own their own windows. Resume our game without changing route.
        onPauseOrDispose { }
    }
}

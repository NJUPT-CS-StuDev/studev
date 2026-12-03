package top.hicancan.studev.map

import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier

/** Present the real campus pack without changing the app's map entry or production resources. */
class TwinSurfaceSmokeActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val source = TwinAssetSource(assets, "twin-smoke", "2026-09-21T12:00:00+08:00")
        setContent {
            TwinSurface(
                source,
                onFirstFrame = { frame ->
                    Log.i(TAG, "first-present adapter=${frame.adapter} surface=${frame.width}x${frame.height} " +
                        "eager=${frame.eagerWireBytes}B draws=${frame.draws} elapsedMs=${frame.elapsedMs}")
                },
                onFailure = { error -> Log.e(TAG, "campus surface failed", error) },
                modifier = Modifier.fillMaxSize(),
            )
        }
    }

    private companion object { const val TAG = "TwinSurfaceSmoke" }
}

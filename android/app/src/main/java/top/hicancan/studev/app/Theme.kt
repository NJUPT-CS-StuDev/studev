package top.hicancan.studev.app

import dev.linen.ui.DarkColors
import dev.linen.ui.LightColors
import dev.linen.ui.LinenTheme
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalView

private val day = Tokens.Color.Light.let {
    LightColors.copy(
        primary = it.brand, onPrimary = it.onBrand, surfaceTint = it.brand,
        primaryContainer = it.brandContainer, onPrimaryContainer = it.onBrandContainer,
        tertiaryContainer = it.brandContainer, onTertiaryContainer = it.onBrandContainer,
        inversePrimary = Tokens.Color.Dark.brand,
    )
}
private val night = Tokens.Color.Dark.let {
    DarkColors.copy(
        primary = it.brand, onPrimary = it.onBrand, surfaceTint = it.brand,
        primaryContainer = it.brandContainer, onPrimaryContainer = it.onBrandContainer,
        tertiaryContainer = it.brandContainer, onTertiaryContainer = it.onBrandContainer,
        inversePrimary = Tokens.Color.Light.brand,
    )
}

@Composable
fun StuDevTheme(content: @Composable () -> Unit) {
    // Local configuration includes the user's application appearance override.
    val dark = isSystemInDarkTheme()
    val colors = if (dark) night else day
    val view = LocalView.current
    val window = (view.context as? android.app.Activity)?.window
    DisposableEffect(view, dark) {
        window?.let {
            androidx.core.view.WindowCompat.getInsetsController(it, view).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
        }
        onDispose { }
    }
    LinenTheme(colors, content)
}

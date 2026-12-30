package io.github.spotlootwin.phone

import android.graphics.Color.TRANSPARENT
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.LocalActivity
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import io.github.spotlootwin.core.Lang

data class Palette(val bg: Color, val card: Color, val line: Color, val text: Color, val dim: Color, val spot: Color, val loot: Color, val win: Color, val on: Color)
private val DARK = Palette(Color(0xFF0E1116), Color(0xFF171B22), Color(0xFF262C36), Color(0xFFE9EDF2), Color(0xFF98A1B0), Color(0xFF7FD8FF), Color(0xFFFF7A1A), Color(0xFF3DDC84), Color.Black)
private val LIGHT = Palette(Color(0xFFF4F6F9), Color(0xFFFFFFFF), Color(0xFFD9DFE7), Color(0xFF14181F), Color(0xFF566070), Color(0xFF0B6A94), Color(0xFFB84600), Color(0xFF17733F), Color.White)

/** Brand colours: Spot = ice, Loot = orange (only for the main action), Win = green (store-confirmed). [on] is the text on them. */
object Slw {
    private var now by mutableStateOf(DARK)
    /** "system", "dark" or "light", as picked in Settings; null until read. */
    var choice by mutableStateOf<String?>(null)
    val bg get() = now.bg
    val card get() = now.card
    val line get() = now.line
    val text get() = now.text
    val dim get() = now.dim
    val spot get() = now.spot
    val loot get() = now.loot
    val win get() = now.win
    val on get() = now.on
    /** On top of game pictures, which are always darkened. */
    val lootOnPicture = Color(0xFFFF8A33)
    val winOnPicture = Color(0xFF3DDC84)
    val spotOnPicture = Color(0xFF7FD8FF)
    internal fun use(dark: Boolean) { val p = if (dark) DARK else LIGHT; if (now != p) now = p }
}

@Composable
fun SlwTheme(content: @Composable () -> Unit) {
    val ctx = LocalContext.current
    val saved = remember { Local(ctx) }              // also reads which language to speak
    if (Slw.choice == null) Slw.choice = saved.theme
    val dark = when (Slw.choice) { "dark" -> true; "light" -> false; else -> isSystemInDarkTheme() }
    Slw.use(dark)
    // The clock and battery have to stay readable on our background, whatever the phone's own theme is.
    val activity = LocalActivity.current as? ComponentActivity
    LaunchedEffect(dark, activity) {
        val bars = if (dark) SystemBarStyle.dark(TRANSPARENT) else SystemBarStyle.light(TRANSPARENT, TRANSPARENT)
        activity?.enableEdgeToEdge(bars, bars)
    }
    val base = if (dark) darkColorScheme() else lightColorScheme()
    MaterialTheme(
        colorScheme = base.copy(
            primary = Slw.loot, onPrimary = Slw.on, secondary = Slw.spot, onSecondary = Slw.on, tertiary = Slw.win,
            secondaryContainer = Slw.line, onSecondaryContainer = Slw.text,
            background = Slw.bg, surface = Slw.card, onBackground = Slw.text, onSurface = Slw.text,
            surfaceVariant = Slw.card, onSurfaceVariant = Slw.dim, outline = Slw.dim, outlineVariant = Slw.line,
            surfaceContainer = Slw.card, surfaceContainerHigh = Slw.card, surfaceContainerHighest = Slw.line, surfaceContainerLow = Slw.card,
        ),
        content = { CompositionLocalProvider(LocalLayoutDirection provides if (Lang.he) LayoutDirection.Rtl else LayoutDirection.Ltr, content = content) },
    )
}

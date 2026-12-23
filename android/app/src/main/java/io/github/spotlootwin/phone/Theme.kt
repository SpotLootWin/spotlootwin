package io.github.spotlootwin.phone

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/** Brand colours: Spot = ice, Loot = orange (only for the main action), Win = green (store-confirmed). */
object Slw {
    val bg = Color(0xFF0E1116)
    val card = Color(0xFF171B22)
    val line = Color(0xFF262C36)
    val text = Color(0xFFE9EDF2)
    val dim = Color(0xFF8B94A3)
    val spot = Color(0xFF7FD8FF)
    val loot = Color(0xFFFF7A1A)
    val win = Color(0xFF3DDC84)
}

@Composable
fun SlwTheme(content: @Composable () -> Unit) = MaterialTheme(
    colorScheme = darkColorScheme(
        primary = Slw.loot, onPrimary = Color.Black, secondary = Slw.spot, tertiary = Slw.win,
        background = Slw.bg, surface = Slw.card, onBackground = Slw.text, onSurface = Slw.text,
        surfaceVariant = Slw.card, onSurfaceVariant = Slw.dim, outline = Slw.line,
    ),
    content = content,
)

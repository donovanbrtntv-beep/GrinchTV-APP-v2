package fr.grinchtv.app.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object GrinchColors {
    val Background = Color(0xFF050705)
    val Surface = Color(0xFF0C100C)
    val SurfaceAlt = Color(0xFF141A14)
    val Border = Color(0xFF1F271F)
    val Green = Color(0xFF65C429)
    val GreenBright = Color(0xFF74D338)
    val GreenSoftBg = Color(0xFF122010)
    val GreenSoftBorder = Color(0xFF2F5B26)
    val Amber = Color(0xFFE3B341)
    val AmberText = Color(0xFFF6E3A8)
    val AmberBg = Color(0xFF1D1A10)
    val AmberBorder = Color(0xFF594B21)
    val Red = Color(0xFFB91C1C)
    val RedSoftBg = Color(0xFF211111)
    val TextPrimary = Color(0xFFF3F5F1)
    val TextSecondary = Color(0xFF9AA39A)
    val TextMuted = Color(0xFF687368)
}

private val GrinchColorScheme = darkColorScheme(
    primary = GrinchColors.Green,
    onPrimary = Color(0xFF071104),
    secondary = GrinchColors.GreenBright,
    background = GrinchColors.Background,
    onBackground = GrinchColors.TextPrimary,
    surface = GrinchColors.Surface,
    onSurface = GrinchColors.TextPrimary,
    surfaceVariant = GrinchColors.SurfaceAlt,
    onSurfaceVariant = GrinchColors.TextSecondary,
    outline = GrinchColors.Border
)

@Composable
fun GrinchTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = GrinchColorScheme,
        content = content
    )
}

package com.hooked.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf

private val LocalHookedColors = staticCompositionLocalOf { LightHookedColors }

@Composable
fun HookedTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    val colors = if (darkTheme) DarkHookedColors else LightHookedColors
    val scheme = if (darkTheme) darkColorScheme() else lightColorScheme()

    CompositionLocalProvider(LocalHookedColors provides colors) {
        MaterialTheme(colorScheme = scheme.withHookedColors(colors), content = content)
    }
}

object HookedTheme {
    val colors: HookedColors
        @Composable @ReadOnlyComposable
        get() = LocalHookedColors.current
}

private fun ColorScheme.withHookedColors(c: HookedColors) = copy(
    primary = c.primary,
    onPrimary = c.primaryContrast,
    primaryContainer = c.subtle,
    onPrimaryContainer = c.text,
    secondary = c.primary,
    onSecondary = c.primaryContrast,
    secondaryContainer = c.sidebarActive,
    onSecondaryContainer = c.text,
    tertiary = c.accent,
    onTertiary = c.accentContrast,
    tertiaryContainer = c.subtle,
    onTertiaryContainer = c.text,
    background = c.canvas,
    onBackground = c.onCanvas,
    surface = c.surface,
    onSurface = c.text,
    surfaceVariant = c.subtle,
    onSurfaceVariant = c.muted,
    surfaceContainerLowest = c.surface,
    surfaceContainerLow = c.surface,
    surfaceContainer = c.surface,
    surfaceContainerHigh = c.surface,
    surfaceContainerHighest = c.subtle,
    inverseSurface = c.text,
    inverseOnSurface = c.surface,
    inversePrimary = c.surface,
    outline = c.border,
    outlineVariant = c.line,
    error = c.danger,
    onError = c.dangerContrast,
    errorContainer = c.danger,
    onErrorContainer = c.dangerContrast,
)

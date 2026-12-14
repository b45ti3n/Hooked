package com.hooked.theme

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color

@Immutable
data class HookedColors(
    // Backgrounds / main text
    val canvas: Color,
    val onCanvas: Color,
    val onCanvasMuted: Color,
    val sidebar: Color,
    val sidebarActive: Color,
    val surface: Color,
    val subtle: Color,
    val text: Color,
    val muted: Color,
    val border: Color,
    val line: Color,
    // Actions / messages
    val primary: Color,
    val primaryHover: Color,
    val primaryContrast: Color,
    val accent: Color,
    val accentContrast: Color,
    val live: Color,
    val danger: Color,
    val dangerHover: Color,
    val dangerContrast: Color,
    val success: Color,
    val focus: Color,
    // Decoration
    val wave: Color,
)

val LightHookedColors = HookedColors(
    canvas = Color(0xFFDFE9EA),
    onCanvas = Color(0xFF10303E),
    onCanvasMuted = Color(0xFF466069),
    sidebar = Color(0xFFD0DEE1),
    sidebarActive = Color(0xFFBFD1D6),
    surface = Color(0xFFF8FBFB),
    subtle = Color(0xFFE8F0F1),
    text = Color(0xFF10303E),
    muted = Color(0xFF466069),
    border = Color(0xFF66818A),
    line = Color(0xFFC3D3D7),
    primary = Color(0xFF1C4A60),
    primaryHover = Color(0xFF123648),
    primaryContrast = Color(0xFFFFFFFF),
    accent = Color(0xFFA0400D),
    accentContrast = Color(0xFFFFFFFF),
    live = Color(0xFF1B6965),
    danger = Color(0xFFA3163F),
    dangerHover = Color(0xFF891B3F),
    dangerContrast = Color(0xFFFFFFFF),
    success = Color(0xFF22694A),
    focus = Color(0xFFA0400D),
    wave = Color(0xFF1C4A60),
)

val DarkHookedColors = HookedColors(
    canvas = Color(0xFF071A2B),
    onCanvas = Color(0xFFE3F0F4),
    onCanvasMuted = Color(0xFFA0BAC8),
    sidebar = Color(0xFF0A2135),
    sidebarActive = Color(0xFF173852),
    surface = Color(0xFF0F2B42),
    subtle = Color(0xFF173852),
    text = Color(0xFFE3F0F4),
    muted = Color(0xFFA0BAC8),
    border = Color(0xFF6588A0),
    line = Color(0xFF21455F),
    primary = Color(0xFFA9D8EA),
    primaryHover = Color(0xFFC9E8F3),
    primaryContrast = Color(0xFF071A2B),
    accent = Color(0xFFFFB74A),
    accentContrast = Color(0xFF071A2B),
    live = Color(0xFF62C9C0),
    danger = Color(0xFFFF9DB4),
    dangerHover = Color(0xFFFFB6C7),
    dangerContrast = Color(0xFF071A2B),
    success = Color(0xFF8FDCAE),
    focus = Color(0xFFFFB74A),
    wave = Color(0xFF62C9C0),
)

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
    // Actions / messages
    val primary: Color,
    val primaryHover: Color,
    val primaryContrast: Color,
    val danger: Color,
    val dangerHover: Color,
    val dangerContrast: Color,
    val success: Color,
    val focus: Color,
    // Decoration
    val seaTop: Color,
    val seaBottom: Color,
    val turquoise: Color,
    val accent: Color,
    val accentText: Color,
    val angel: Color,
)

val LightHookedColors = HookedColors(
    canvas = Color(0xFF2E6C85),
    onCanvas = Color(0xFFFFFFFF),
    onCanvasMuted = Color(0xFFD7EBF0),
    sidebar = Color(0xFFEEF4F5),
    sidebarActive = Color(0xFFD3E6EA),
    surface = Color(0xFFF7FAFA),
    subtle = Color(0xFFE3EEF0),
    text = Color(0xFF12313C),
    muted = Color(0xFF4A6670),
    border = Color(0xFF6E8C96),
    primary = Color(0xFF2B5A6C),
    primaryHover = Color(0xFF1F4553),
    primaryContrast = Color(0xFFFFFFFF),
    danger = Color(0xFFB3263E),
    dangerHover = Color(0xFF921D31),
    dangerContrast = Color(0xFFFFFFFF),
    success = Color(0xFF196B56),
    focus = Color(0xFF2483B3),
    seaTop = Color(0xFF6FB3AD),
    seaBottom = Color(0xFF2B5A6C),
    turquoise = Color(0xFF6FB3AD),
    accent = Color(0xFFF2D3D6),
    accentText = Color(0xFF12313C),
    angel = Color(0xFF93C4CF),
)

val DarkHookedColors = HookedColors(
    canvas = Color(0xFF0F2547),
    onCanvas = Color(0xFFE8F6F9),
    onCanvasMuted = Color(0xFFA9C6DA),
    sidebar = Color(0xFF0B1C38),
    sidebarActive = Color(0xFF1D3F73),
    surface = Color(0xFF163665),
    subtle = Color(0xFF1D4378),
    text = Color(0xFFE8F6F9),
    muted = Color(0xFFA9C6DA),
    border = Color(0xFF6E97CC),
    primary = Color(0xFF82D7E1),
    primaryHover = Color(0xFFA5E3EA),
    primaryContrast = Color(0xFF0B1C38),
    danger = Color(0xFFFF9AAE),
    dangerHover = Color(0xFFFFB8C6),
    dangerContrast = Color(0xFF0B1C38),
    success = Color(0xFF7FDBB6),
    focus = Color(0xFF82D7E1),
    seaTop = Color(0xFF2483B3),
    seaBottom = Color(0xFF0B1C38),
    turquoise = Color(0xFF82D7E1),
    accent = Color(0xFFCB9FBF),
    accentText = Color(0xFF0B1C38),
    angel = Color(0xFF906FAC),
)

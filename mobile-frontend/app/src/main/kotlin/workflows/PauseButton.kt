package com.hooked.workflows

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon

import com.hooked.theme.HookedTheme

@Composable
fun PauseButton(isRunning: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, size: Dp = 40.dp, enabled: Boolean = true) {
    val colors = HookedTheme.colors

    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.size(size),
        shape = RoundedCornerShape(8.dp),
        contentPadding = PaddingValues(0.dp),
        colors = ButtonDefaults.buttonColors(
            containerColor = if (isRunning) colors.live else colors.primary,
            contentColor = if (isRunning) colors.surface else colors.primaryContrast,
        ),
    ) {
        Icon(
            imageVector = if (isRunning) Icons.Filled.Pause else Icons.Filled.PlayArrow,
            contentDescription = if (isRunning) "Pause workflow" else "Start workflow",
            modifier = Modifier.size(size * 0.6f),
        )
    }
}

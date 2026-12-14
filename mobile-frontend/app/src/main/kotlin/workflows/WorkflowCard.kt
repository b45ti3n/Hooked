package com.hooked.workflows

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

import com.hooked.theme.HookedTheme

@Composable
fun WorkflowCard()
{
    var isRunning by remember { mutableStateOf(true) }

    ElevatedCard (
        onClick = {},
        colors = CardDefaults.cardColors(
            containerColor = HookedTheme.colors.surface,
            contentColor = HookedTheme.colors.text,
        ),
        modifier = Modifier.fillMaxWidth().padding(15.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth().padding(15.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            Column() {
                Text("My workflow")
                Text("Gmail → Discord", color = HookedTheme.colors.muted)
            }
            PauseButton(isRunning = isRunning, onClick = {isRunning = !isRunning})
        }
    }
}

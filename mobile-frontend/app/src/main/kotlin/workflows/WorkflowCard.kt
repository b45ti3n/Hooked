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
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

import com.hooked.theme.HookedTheme

@Composable
fun WorkflowCard(
    workflow: Workflow,
    serviceName: (String) -> String,
    busy: Boolean,
    onSetEnabled: (Boolean) -> Unit,
) {
    val services = listOf(workflow.trigger.service) + (workflow.services - workflow.trigger.service)

    ElevatedCard (
        onClick = {},
        colors = CardDefaults.cardColors(
            containerColor = HookedTheme.colors.surface,
            contentColor = HookedTheme.colors.text,
        ),
        modifier = Modifier.fillMaxWidth().padding(15.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth().padding(15.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            Column(modifier = Modifier.weight(1f).padding(end = 15.dp)) {
                Text(workflow.name)
                Text(services.joinToString(" → ", transform = serviceName), color = HookedTheme.colors.muted)
            }
            PauseButton(
                isRunning = workflow.enabled,
                onClick = { onSetEnabled(!workflow.enabled) },
                enabled = !busy,
            )
        }
    }
}

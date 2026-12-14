import androidx.compose.runtime.Composable
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.res.imageResource
import androidx.compose.material.icons.Icons
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Scaffold
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedTextField
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel

import com.hooked.R
import com.hooked.theme.HookedTheme
import com.hooked.AppViewModelFactory
import com.hooked.workflows.Workflow
import com.hooked.workflows.WorkflowCard
import com.hooked.workflows.WorkflowsUiState
import com.hooked.workflows.WorkflowsViewModel

@Composable
fun HomePage(
    onLogout: () -> Unit,
    viewModel: WorkflowsViewModel = viewModel(factory = AppViewModelFactory),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }

    LifecycleResumeEffect(viewModel) {
        viewModel.load()
        onPauseOrDispose {}
    }

    val error = state.error.takeIf { state.workflows != null }
    LaunchedEffect(error) {
        if (error != null) {
            snackbar.showSnackbar(error)
            viewModel.dismissError()
        }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        containerColor = HookedTheme.colors.canvas,
        contentColor = HookedTheme.colors.onCanvas,
        topBar = {
            HomeTopBar(
                onLogoutClick = onLogout
            )
        }
    ) { innerPadding ->
        Column(modifier = Modifier
            .fillMaxSize()
            .padding(innerPadding)) {
            DataOverview(state.workflows)
            WorkflowSearchBar()
            WorkflowCardsList(state, onSetEnabled = viewModel::setEnabled, onRetry = viewModel::load)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeTopBar(onLogoutClick: () -> Unit){
    var menuOpen by remember {mutableStateOf(false)}

    TopAppBar(
        colors = TopAppBarDefaults.topAppBarColors(
            containerColor = HookedTheme.colors.sidebar,
            titleContentColor = HookedTheme.colors.text,
            actionIconContentColor = HookedTheme.colors.text,
        ),
        title = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Image(
                    bitmap = ImageBitmap.imageResource(R.drawable.logo),
                    contentDescription = "Hooked logo",
                    filterQuality = FilterQuality.High,
                    modifier = Modifier.height(32.dp)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text("Hooked")
            }
        },
        actions = {
            OutlinedButton(
                onClick = onLogoutClick,
                border = BorderStroke(1.dp, HookedTheme.colors.border),
                colors = ButtonDefaults.outlinedButtonColors(containerColor = HookedTheme.colors.surface, contentColor = HookedTheme.colors.text)
            ) {
                Text("Logout")
            }
        }
    )
}

@Composable
fun DataOverview(workflows: List<Workflow>?) {
    val total = workflows?.size
    val running = workflows?.count { it.enabled }

    Box(modifier = Modifier
        .fillMaxWidth()
        .padding(15.dp)
        .background(HookedTheme.colors.surface, RoundedCornerShape(10.dp))
        .border(1.dp, HookedTheme.colors.line, RoundedCornerShape(10.dp))
        .padding(15.dp)
    ) {
        Column {
            Text("Total of ${total ?: "–"} workflows", color = HookedTheme.colors.text)
            Text(if (total == null || running == null) "– running, – paused" else "$running running, ${total - running} paused", color = HookedTheme.colors.muted)
        }
    }
}

@Composable
fun WorkflowSearchBar() {
        OutlinedTextField(
            modifier = Modifier.fillMaxWidth().padding(15.dp),
            shape = RoundedCornerShape(30.dp),
            value = "",
            onValueChange = {},
            placeholder = {Text("Search by name or services")},
            singleLine = true,
            colors = OutlinedTextFieldDefaults.colors(
                focusedContainerColor = HookedTheme.colors.surface,
                unfocusedContainerColor = HookedTheme.colors.surface,
                focusedBorderColor = HookedTheme.colors.accent,
                unfocusedBorderColor = HookedTheme.colors.border,
                focusedTextColor = HookedTheme.colors.text,
                unfocusedTextColor = HookedTheme.colors.text,
                focusedPlaceholderColor = HookedTheme.colors.muted,
                unfocusedPlaceholderColor = HookedTheme.colors.muted,
                focusedLeadingIconColor = HookedTheme.colors.muted,
                unfocusedLeadingIconColor = HookedTheme.colors.muted,
                cursorColor = HookedTheme.colors.text,
            ),
            leadingIcon = {Icon(Icons.Filled.Search, contentDescription = null)})
}

@Composable
fun WorkflowCardsList(
    state: WorkflowsUiState,
    onSetEnabled: (Workflow, Boolean) -> Unit,
    onRetry: () -> Unit,
) {
    val workflows = state.workflows

    when {
        workflows == null && state.error != null -> Column(modifier = Modifier.padding(15.dp)) {
            Text("We couldn't load your workflows. ${state.error}", color = HookedTheme.colors.onCanvas)
            OutlinedButton(
                onClick = onRetry,
                border = BorderStroke(1.dp, HookedTheme.colors.border),
                colors = ButtonDefaults.outlinedButtonColors(containerColor = HookedTheme.colors.surface, contentColor = HookedTheme.colors.text)
            ) {
                Text("Try again")
            }
        }
        workflows == null -> Box(Modifier.fillMaxWidth().padding(15.dp), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = HookedTheme.colors.onCanvas)
        }
        workflows.isEmpty() -> Text(
            "You don't have any workflows yet.",
            color = HookedTheme.colors.onCanvasMuted,
            modifier = Modifier.padding(15.dp)
        )
        else -> LazyColumn {
            items(workflows, key = { it.id }) { workflow ->
                WorkflowCard(
                    workflow = workflow,
                    serviceName = state::serviceName,
                    busy = workflow.id in state.busy,
                    onSetEnabled = { enabled -> onSetEnabled(workflow, enabled) },
                )
            }
        }
    }
}

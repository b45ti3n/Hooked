import androidx.compose.runtime.Composable
import com.hooked.R
import com.hooked.theme.HookedTheme
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Alignment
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
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.unit.dp

import com.hooked.workflows.WorkflowCard

@Composable
fun HomePage(onLogout: () -> Unit) {
    Scaffold(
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
            DataOverview()
            WorkflowSearchBar()
            WorkflowCardsList()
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
                border = BorderStroke(2.dp, HookedTheme.colors.primary),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = HookedTheme.colors.primary)
            ) {
                Text("Logout")
            }
        }
    )
}

@Composable
fun DataOverview() {
    Box(modifier = Modifier
        .fillMaxWidth()
        .padding(15.dp)
        .background(HookedTheme.colors.surface.copy(alpha = 0.15f), RoundedCornerShape(10.dp))
        .padding(15.dp)
    ) {
        Column {
            Text("Total of 0 workflows", color = HookedTheme.colors.onCanvas)
            Text("0 running, 0 paused", color = HookedTheme.colors.onCanvasMuted)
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
                focusedContainerColor = HookedTheme.colors.surface.copy(alpha = 0.15f),
                unfocusedContainerColor = HookedTheme.colors.surface.copy(alpha = 0.15f),
                focusedBorderColor = HookedTheme.colors.onCanvas,
                unfocusedBorderColor = HookedTheme.colors.onCanvasMuted,
                focusedTextColor = HookedTheme.colors.onCanvas,
                unfocusedTextColor = HookedTheme.colors.onCanvas,
                focusedPlaceholderColor = HookedTheme.colors.onCanvasMuted,
                unfocusedPlaceholderColor = HookedTheme.colors.onCanvasMuted,
                focusedLeadingIconColor = HookedTheme.colors.onCanvasMuted,
                unfocusedLeadingIconColor = HookedTheme.colors.onCanvasMuted,
                cursorColor = HookedTheme.colors.onCanvas,
            ),
            leadingIcon = {Icon(Icons.Filled.Search, contentDescription = null)})
}

@Composable
fun WorkflowCardsList()
{
    LazyColumn {
        item {WorkflowCard()}
    }
}
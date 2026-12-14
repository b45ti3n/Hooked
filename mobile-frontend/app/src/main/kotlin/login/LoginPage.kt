package com.hooked.login

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.imageResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.area.AppViewModelFactory
import com.area.BuildConfig
import com.area.R
import com.area.api.SESSION_EXPIRED
import com.area.theme.HookedTheme

@Composable
fun LoginPage(
    sessionExpired: Boolean,
    viewModel: LoginViewModel = viewModel(factory = AppViewModelFactory),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val localNetworkRequest = rememberLauncherForActivityResult(RequestPermission()) { granted ->
        if (granted) viewModel.login() else viewModel.onLocalNetworkDenied()
    }
    val message = state.error ?: SESSION_EXPIRED.takeIf { sessionExpired }
    val colors = HookedTheme.colors

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Brush.verticalGradient(listOf(colors.seaTop, colors.seaBottom)))
    ) {
        Waves(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .fillMaxHeight(1f / 3f)
        )
        Column(
            modifier = Modifier
                .fillMaxSize()
                .systemBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 384.dp)
                    .fillMaxWidth()
                    .shadow(16.dp, RoundedCornerShape(16.dp))
                    .background(colors.surface, RoundedCornerShape(16.dp))
                    .padding(32.dp)
            ) {
                HookedLogo()
                Spacer(Modifier.height(24.dp))
                Text(
                    "Sign in",
                    color = colors.text,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.SemiBold
                )
                Spacer(Modifier.height(16.dp))
                if (message != null) {
                    Text(message, color = colors.danger, fontSize = 14.sp)
                    Spacer(Modifier.height(16.dp))
                }
                LoginField(
                    label = "Email",
                    value = state.email,
                    onValueChange = viewModel::onEmailChange,
                    keyboardType = KeyboardType.Email
                )
                Spacer(Modifier.height(16.dp))
                LoginField(
                    label = "Password",
                    value = state.password,
                    onValueChange = viewModel::onPasswordChange,
                    keyboardType = KeyboardType.Password,
                    visualTransformation = PasswordVisualTransformation()
                )
                Spacer(Modifier.height(16.dp))
                Button(
                    onClick = {
                        if (needsLocalNetworkPermission(context, BuildConfig.SERVER_URL)) {
                            localNetworkRequest.launch(Manifest.permission.ACCESS_LOCAL_NETWORK)
                        } else {
                            viewModel.login()
                        }
                    },
                    enabled = !state.submitting,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(6.dp)
                ) {
                    Text("Sign in")
                }
                Spacer(Modifier.height(24.dp))
                SignupLink(onClick = {})
            }
        }
    }
}

@Composable
private fun LoginField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    keyboardType: KeyboardType,
    visualTransformation: VisualTransformation = VisualTransformation.None,
) {
    val colors = HookedTheme.colors

    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, color = colors.text, fontSize = 14.sp, fontWeight = FontWeight.Medium)
        OutlinedTextField(
            value = value,
            onValueChange = onValueChange,
            modifier = Modifier
                .fillMaxWidth()
                .semantics { contentDescription = label },
            singleLine = true,
            shape = RoundedCornerShape(6.dp),
            textStyle = TextStyle(fontSize = 14.sp),
            keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
            visualTransformation = visualTransformation,
            colors = OutlinedTextFieldDefaults.colors(
                focusedTextColor = colors.text,
                unfocusedTextColor = colors.text,
                focusedContainerColor = colors.surface,
                unfocusedContainerColor = colors.surface,
                focusedBorderColor = colors.focus,
                unfocusedBorderColor = colors.border,
                cursorColor = colors.text,
            )
        )
    }
}

@Composable
private fun SignupLink(onClick: () -> Unit) {
    val linkStyle = SpanStyle(
        color = HookedTheme.colors.primary,
        fontWeight = FontWeight.Medium,
        textDecoration = TextDecoration.Underline
    )

    Text(
        buildAnnotatedString {
            append("Don't have an account? ")
            withLink(LinkAnnotation.Clickable("signup", TextLinkStyles(linkStyle)) { onClick() }) {
                append("Create one")
            }
        },
        color = HookedTheme.colors.muted,
        fontSize = 14.sp
    )
}

@Composable
private fun HookedLogo() {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Image(
            bitmap = ImageBitmap.imageResource(R.drawable.logo),
            contentDescription = "Hooked logo",
            filterQuality = FilterQuality.High,
            modifier = Modifier.height(40.dp)
        )
        Text(
            "Hooked",
            color = HookedTheme.colors.text,
            fontSize = 24.sp,
            fontWeight = FontWeight.Bold
        )
    }
}

@Composable
private fun Waves(modifier: Modifier = Modifier) {
    Image(
        painter = painterResource(R.drawable.waves),
        contentDescription = null,
        contentScale = ContentScale.FillBounds,
        colorFilter = ColorFilter.tint(HookedTheme.colors.seaTop),
        modifier = modifier
    )
}

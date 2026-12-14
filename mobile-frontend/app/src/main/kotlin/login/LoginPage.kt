package com.hooked.login

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel

import com.hooked.AppViewModelFactory
import com.hooked.api.SESSION_EXPIRED

@Composable
fun LoginPage(
    sessionExpired: Boolean,
    onSignup: () -> Unit,
    viewModel: LoginViewModel = viewModel(factory = AppViewModelFactory),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val submit = rememberLocalNetworkRequest(
        onAllowed = viewModel::login,
        onDenied = viewModel::onLocalNetworkDenied,
    )
    val message = state.error ?: SESSION_EXPIRED.takeIf { sessionExpired }

    AuthLayout(title = "Sign in") {
        if (message != null) AuthError(message)
        AuthField(
            label = "Email",
            value = state.email,
            onValueChange = viewModel::onEmailChange,
        )
        AuthField(
            label = "Password",
            value = state.password,
            onValueChange = viewModel::onPasswordChange,
            isPassword = true,
        )
        AuthButton("Sign in", enabled = !state.submitting, onClick = submit)
        AuthLink(prefix = "Don't have an account? ", link = "Create one", onClick = onSignup)
    }
}

package com.hooked.login

import androidx.activity.compose.BackHandler
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel

import com.hooked.AppViewModelFactory
import com.hooked.theme.HookedTheme

@Composable
fun SignupPage(
    onBackToLogin: () -> Unit,
    viewModel: SignupViewModel = viewModel(factory = AppViewModelFactory),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val submit = rememberLocalNetworkRequest(
        onAllowed = viewModel::register,
        onDenied = viewModel::onLocalNetworkDenied,
    )
    val leave = {
        viewModel.reset()
        onBackToLogin()
    }
    BackHandler(onBack = leave)

    val registeredEmail = state.registeredEmail
    if (registeredEmail != null) {
        AuthLayout(title = "Check your inbox") {
            Text(
                "We sent a confirmation link to $registeredEmail. " +
                    "Open it to activate your account, then sign in.",
                color = HookedTheme.colors.success,
                fontSize = 14.sp
            )
            AuthLink(link = "Back to sign in", onClick = leave)
        }
        return
    }

    AuthLayout(title = "Create your account") {
        state.error?.let { AuthError(it) }
        AuthField(
            label = "Email",
            value = state.email,
            onValueChange = viewModel::onEmailChange,
            error = state.emailError,
        )
        AuthField(
            label = "Password",
            value = state.password,
            onValueChange = viewModel::onPasswordChange,
            isPassword = true,
            hint = "At least $PASSWORD_MIN characters.",
            error = state.passwordError,
        )
        AuthField(
            label = "Confirm password",
            value = state.confirmPassword,
            onValueChange = viewModel::onConfirmPasswordChange,
            isPassword = true,
            error = state.confirmPasswordError,
        )
        AuthButton("Create account", enabled = !state.submitting, onClick = submit)
        AuthLink(prefix = "Already have an account? ", link = "Sign in", onClick = leave)
    }
}

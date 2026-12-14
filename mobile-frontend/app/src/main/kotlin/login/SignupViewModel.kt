package com.hooked.login

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import java.util.Locale
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

import com.hooked.api.ApiException
import com.hooked.api.userMessage
import com.hooked.auth.AuthService

const val PASSWORD_MIN = 10
const val PASSWORD_MAX = 128

private const val REQUIRED = "This field is required."
private const val INVALID_EMAIL = "Enter a valid email address."
private const val PASSWORD_TOO_SHORT = "Use at least $PASSWORD_MIN characters."
private const val PASSWORD_TOO_LONG = "Use at most $PASSWORD_MAX characters."

data class SignupUiState(
    val email: String = "",
    val password: String = "",
    val confirmPassword: String = "",
    val emailError: String? = null,
    val passwordError: String? = null,
    val confirmPasswordError: String? = null,
    val submitting: Boolean = false,
    val error: String? = null,
    val registeredEmail: String? = null,
)

class SignupViewModel(private val service: AuthService) : ViewModel() {

    private val _state = MutableStateFlow(SignupUiState())
    val state: StateFlow<SignupUiState> = _state.asStateFlow()

    private var registering: Job? = null

    fun onEmailChange(value: String) =
        _state.update { it.copy(email = value, emailError = null) }

    fun onPasswordChange(value: String) =
        _state.update { it.copy(password = value, passwordError = null) }

    fun onConfirmPasswordChange(value: String) =
        _state.update { it.copy(confirmPassword = value, confirmPasswordError = null) }

    fun onLocalNetworkDenied() =
        _state.update { it.copy(error = LOCAL_NETWORK_DENIED) }

    fun reset() {
        registering?.cancel()
        _state.value = SignupUiState()
    }

    fun register() {
        if (_state.value.submitting) return
        val form = _state.value.validated()
        if (form.emailError != null || form.passwordError != null || form.confirmPasswordError != null) {
            _state.value = form
            return
        }
        _state.value = form.copy(submitting = true)
        registering = viewModelScope.launch {
            val email = form.email.trim()
            val result = try {
                service.register(email, form.password, emailLanguage())
                SignupUiState(registeredEmail = email)
            } catch (error: ApiException) {
                form.withServerError(error)
            }
            _state.value = result
        }
    }

    private fun emailLanguage() = if (Locale.getDefault().language == "fr") "fr" else "en"
}

private fun SignupUiState.validated(): SignupUiState {
    val passwordLength = password.codePointCount(0, password.length)
    return copy(
        error = null,
        emailError = when {
            email.isBlank() -> REQUIRED
            '@' !in email -> INVALID_EMAIL
            else -> null
        },
        passwordError = when {
            password.isEmpty() -> REQUIRED
            passwordLength < PASSWORD_MIN -> PASSWORD_TOO_SHORT
            passwordLength > PASSWORD_MAX -> PASSWORD_TOO_LONG
            else -> null
        },
        confirmPasswordError = when {
            confirmPassword.isEmpty() -> REQUIRED
            confirmPassword != password -> "The passwords don't match."
            else -> null
        },
    )
}

private fun SignupUiState.withServerError(error: ApiException): SignupUiState {
    val email = error.fieldErrors.find { it.path == "/email" }
    val password = error.fieldErrors.find { it.path == "/password" }
    if (email == null && password == null) return copy(error = error.userMessage())
    return copy(
        emailError = email?.let { INVALID_EMAIL },
        passwordError = when (password?.code) {
            null -> null
            "too_short" -> PASSWORD_TOO_SHORT
            "too_long" -> PASSWORD_TOO_LONG
            else -> error.userMessage()
        },
    )
}

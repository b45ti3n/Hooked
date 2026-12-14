package com.hooked.login

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

import com.hooked.api.ApiException
import com.hooked.api.userMessage
import com.hooked.auth.Session

data class LoginUiState(
    val email: String = "",
    val password: String = "",
    val submitting: Boolean = false,
    val error: String? = null,
)

class LoginViewModel(private val session: Session) : ViewModel() {

    private val _state = MutableStateFlow(LoginUiState())
    val state: StateFlow<LoginUiState> = _state.asStateFlow()

    fun onEmailChange(value: String) = _state.update { it.copy(email = value) }
    fun onPasswordChange(value: String) = _state.update { it.copy(password = value) }

    fun onLocalNetworkDenied() =
        _state.update { it.copy(error = LOCAL_NETWORK_DENIED) }

    fun login() {
        val form = _state.value
        if (form.submitting) return
        if (form.email.isBlank() || form.password.isEmpty()) {
            _state.update { it.copy(error = "Enter your email and password.") }
            return
        }
        _state.update { it.copy(submitting = true, error = null) }
        viewModelScope.launch {
            try {
                session.login(form.email.trim(), form.password)
                _state.update { it.copy(password = "") }
            } catch (error: ApiException) {
                _state.update { it.copy(error = error.userMessage()) }
            } finally {
                _state.update { it.copy(submitting = false) }
            }
        }
    }
}

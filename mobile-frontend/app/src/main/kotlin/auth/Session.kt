package com.hooked.auth

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

import com.hooked.api.ApiException

sealed interface SessionState {
    data object Restoring : SessionState
    data object SignedIn : SessionState

    data class SignedOut(val expired: Boolean = false) : SessionState
}

class Session(
    private val service: AuthService,
    private val store: RefreshTokenStore,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow<SessionState>(SessionState.Restoring)
    val state: StateFlow<SessionState> = _state.asStateFlow()

    private val lock = Mutex()

    @Volatile
    private var accessToken: String? = null

    suspend fun restore() = lock.withLock {
        if (_state.value == SessionState.Restoring) {
            _state.value =
                if (store.load() != null) SessionState.SignedIn else SessionState.SignedOut()
        }
    }

    suspend fun login(email: String, password: String) = lock.withLock {
        accept(service.login(email, password))
        _state.value = SessionState.SignedIn
    }

    fun logout(): Job = scope.launch {
        val refreshToken = lock.withLock { store.load().also { forget(expired = false) } }
        try {
            if (refreshToken != null) service.logout(refreshToken)
        } catch (_: ApiException) {}
    }

    suspend fun <T> authorized(request: suspend (accessToken: String) -> T): T {
        val token = accessToken ?: refresh(refused = null)
        try {
            return request(token)
        } catch (error: ApiException) {
            if (error.status != 401) throw error
        }
        val newToken = refresh(refused = token)
        try {
            return request(newToken)
        } catch (error: ApiException) {
            if (error.status == 401) {
                lock.withLock { if (accessToken == newToken) forget(expired = true) }
            }
            throw error
        }
    }

    private suspend fun refresh(refused: String?): String = scope.async {
        lock.withLock {
            val current = accessToken
            if (current != null && current != refused) return@withLock current

            val refreshToken = store.load() ?: throw ApiException("unauthenticated", 401)
            try {
                accept(service.refresh(refreshToken))
            } catch (error: ApiException) {
                if (error.code == "invalid_refresh_token") forget(expired = true)
                throw error
            }
        }
    }.await()

    private suspend fun accept(tokens: Tokens): String {
        store.save(tokens.refreshToken)
        accessToken = tokens.accessToken
        return tokens.accessToken
    }

    private suspend fun forget(expired: Boolean) {
        accessToken = null
        store.clear()
        _state.value = SessionState.SignedOut(expired)
    }
}

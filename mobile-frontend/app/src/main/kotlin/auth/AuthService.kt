package com.hooked.auth

import kotlinx.serialization.Serializable

import com.hooked.api.ApiClient
import com.hooked.api.apiJson
import com.hooked.api.decodeAnswer

@Serializable
data class Tokens(val accessToken: String, val refreshToken: String)

@Serializable
private data class RegisterBody(val email: String, val password: String, val locale: String)

@Serializable
private data class LoginBody(val email: String, val password: String, val client: String)

@Serializable
private data class RefreshTokenBody(val refreshToken: String)


class AuthService(private val client: ApiClient) {

    suspend fun register(email: String, password: String, locale: String) {
        val body = apiJson.encodeToString(RegisterBody(email, password, locale))
        client.send("POST", "/auth/register", body)
    }

    suspend fun login(email: String, password: String): Tokens {
        val body = apiJson.encodeToString(LoginBody(email, password, client = "mobile"))
        return decodeAnswer(client.send("POST", "/auth/login", body))
    }

    suspend fun refresh(refreshToken: String): Tokens {
        val body = apiJson.encodeToString(RefreshTokenBody(refreshToken))
        return decodeAnswer(client.send("POST", "/auth/refresh", body))
    }

    suspend fun logout(refreshToken: String) {
        client.send("POST", "/auth/logout", apiJson.encodeToString(RefreshTokenBody(refreshToken)))
    }
}

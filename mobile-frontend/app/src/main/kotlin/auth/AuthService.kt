package com.area.auth

import com.area.api.ApiClient
import com.area.api.apiJson
import com.area.api.decodeAnswer
import kotlinx.serialization.Serializable

@Serializable
data class Tokens(val accessToken: String, val refreshToken: String)

@Serializable
private data class LoginBody(val email: String, val password: String, val client: String)

@Serializable
private data class RefreshTokenBody(val refreshToken: String)


class AuthService(private val client: ApiClient) {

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

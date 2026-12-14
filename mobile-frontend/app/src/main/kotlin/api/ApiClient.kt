package com.hooked.api

import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

@Serializable
data class FieldError(val path: String = "", val code: String = "")

class ApiException(
    val code: String,
    val status: Int? = null,
    val services: List<String> = emptyList(),
    val fieldErrors: List<FieldError> = emptyList(),
) : Exception(code)

@Serializable
private data class Problem(
    val code: String = "unknown",
    val services: List<String> = emptyList(),
    val errors: List<FieldError> = emptyList(),
)

val apiJson = Json {
    ignoreUnknownKeys = true
}

class ApiClient(
    serverUrl: String,
    private val http: OkHttpClient = OkHttpClient(),
) {
    private val baseUrl = "${serverUrl.trimEnd('/')}/api/v1"

    suspend fun send(
        method: String,
        path: String,
        body: String? = null,
        accessToken: String? = null,
    ): String {
        val request = Request.Builder()
            .url("$baseUrl$path")
            .method(method, body?.toRequestBody("application/json".toMediaType()))
            .apply { if (accessToken != null) header("Authorization", "Bearer $accessToken") }
            .build()

        return withContext(Dispatchers.IO) {
            try {
                http.newCall(request).execute().use { response ->
                    val text = response.body.string()
                    if (!response.isSuccessful) throw toApiException(response.code, text)
                    text
                }
            } catch (_: IOException) {
                throw ApiException("network")
            }
        }
    }

    private fun toApiException(status: Int, body: String): ApiException {
        val problem = try {
            apiJson.decodeFromString<Problem>(body)
        } catch (_: SerializationException) {
            Problem()
        }
        return ApiException(problem.code, status, problem.services, problem.errors)
    }
}

inline fun <reified T> decodeAnswer(body: String): T =
    try {
        apiJson.decodeFromString<T>(body)
    } catch (_: SerializationException) {
        throw ApiException("unknown")
    }

package com.hooked.api

fun ApiException.userMessage(serviceName: (String) -> String = { it }): String = when (code) {
    "invalid_credentials" -> "Wrong email or password."
    "email_not_verified" -> "Confirm your email first: open the link we sent you."
    "validation_failed" -> "Some fields are not valid."
    "rate_limited" -> "Too many attempts. Wait a minute and try again."
    "invalid_refresh_token", "unauthenticated" -> SESSION_EXPIRED
    "not_found" -> "This workflow doesn't exist anymore."
    "connection_required" ->
        "Connect ${services.joinToString(transform = serviceName)} first to enable this workflow."
    "network" -> "Can't reach the server. Check your connection."
    else -> "Something went wrong. Please try again."
}

const val SESSION_EXPIRED = "Your session has expired. Please sign in again."

package com.area.login

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

private val PRIVATE_IPV4 = Regex("""(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)[\d.]+""")

fun needsLocalNetworkPermission(context: Context, serverUrl: String): Boolean =
    Build.VERSION.SDK_INT >= 37 &&
        isLocalNetwork(serverUrl) &&
        context.checkSelfPermission(Manifest.permission.ACCESS_LOCAL_NETWORK) !=
        PackageManager.PERMISSION_GRANTED

internal fun isLocalNetwork(serverUrl: String): Boolean {
    val host = serverUrl.toHttpUrlOrNull()?.host ?: return false

    if (host == "localhost")
        return false
    return PRIVATE_IPV4.matches(host) || host.endsWith(".local") || '.' !in host && ':' !in host
}

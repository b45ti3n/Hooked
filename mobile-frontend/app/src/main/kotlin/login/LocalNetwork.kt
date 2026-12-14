package com.hooked.login

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

import com.hooked.BuildConfig

private val PRIVATE_IPV4 = Regex("""(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)[\d.]+""")

const val LOCAL_NETWORK_DENIED = "Allow access to the local network to reach this server."

@Composable
fun rememberLocalNetworkRequest(onAllowed: () -> Unit, onDenied: () -> Unit): () -> Unit {
    val context = LocalContext.current
    val request = rememberLauncherForActivityResult(RequestPermission()) { granted ->
        if (granted) onAllowed() else onDenied()
    }
    return {
        if (needsLocalNetworkPermission(context, BuildConfig.SERVER_URL)) {
            request.launch(Manifest.permission.ACCESS_LOCAL_NETWORK)
        } else {
            onAllowed()
        }
    }
}

private fun needsLocalNetworkPermission(context: Context, serverUrl: String): Boolean =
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

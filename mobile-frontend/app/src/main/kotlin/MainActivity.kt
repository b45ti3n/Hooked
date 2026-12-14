package com.hooked

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent

import HomePage
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.area.auth.SessionState
import com.area.login.LoginPage
import com.area.theme.HookedTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val session = (application as AreaApplication).session
        setContent {
            HookedTheme {
                val state by session.state.collectAsStateWithLifecycle()

                when (val current = state) {
                    SessionState.Restoring ->
                        Box(Modifier.fillMaxSize().background(HookedTheme.colors.canvas))
                    SessionState.SignedIn -> HomePage(onLogout = { session.logout() })
                    is SessionState.SignedOut -> LoginPage(sessionExpired = current.expired)
                }
            }
        }
    }
}

package com.hooked

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle

import HomePage
import com.hooked.auth.SessionState
import com.hooked.login.LoginPage
import com.hooked.login.SignupPage
import com.hooked.theme.HookedTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val session = (application as AreaApplication).session
        setContent {
            HookedTheme {
                val state by session.state.collectAsStateWithLifecycle()

                when (val current = state) {
                    SessionState.Restoring ->
                        Box(Modifier.fillMaxSize().background(HookedTheme.colors.canvas))
                    SessionState.SignedIn -> HomePage(onLogout = { session.logout() })
                    is SessionState.SignedOut -> {
                        var showSignup by rememberSaveable { mutableStateOf(false) }

                        if (showSignup) {
                            SignupPage(onBackToLogin = { showSignup = false })
                        } else {
                            LoginPage(
                                sessionExpired = current.expired,
                                onSignup = { showSignup = true },
                            )
                        }
                    }
                }
            }
        }
    }
}

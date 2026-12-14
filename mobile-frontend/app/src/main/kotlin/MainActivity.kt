package com.hooked

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent

import HomePage
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import com.hooked.login.LoginPage
import com.hooked.theme.HookedTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            HookedTheme {
                var loggedIn by rememberSaveable{mutableStateOf(false)}

                if (loggedIn) {
                    HomePage({loggedIn = false})
                } else {
                    LoginPage(onLogin = {loggedIn = true})
                }
            }
        }
    }
}

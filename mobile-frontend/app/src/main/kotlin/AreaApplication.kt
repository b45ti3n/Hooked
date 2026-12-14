package com.hooked

import android.app.Application
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

import com.hooked.api.ApiClient
import com.hooked.auth.AuthService
import com.hooked.auth.DeviceStore
import com.hooked.auth.Session
import com.hooked.login.LoginViewModel
import com.hooked.login.SignupViewModel
import com.hooked.workflows.WorkflowsApi
import com.hooked.workflows.WorkflowsViewModel

class AreaApplication : Application() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    private val client by lazy { ApiClient(BuildConfig.SERVER_URL) }
    val authService by lazy { AuthService(client) }
    val session by lazy { Session(authService, DeviceStore(this), scope) }
    val workflows by lazy { WorkflowsApi(client, session) }

    override fun onCreate() {
        super.onCreate()
        scope.launch { session.restore() }
    }
}

val AppViewModelFactory = viewModelFactory {
    initializer {
        val app = this[APPLICATION_KEY] as AreaApplication
        LoginViewModel(app.session)
    }
    initializer {
        val app = this[APPLICATION_KEY] as AreaApplication
        SignupViewModel(app.authService)
    }
    initializer {
        val app = this[APPLICATION_KEY] as AreaApplication
        WorkflowsViewModel(app.workflows, app.session)
    }
}

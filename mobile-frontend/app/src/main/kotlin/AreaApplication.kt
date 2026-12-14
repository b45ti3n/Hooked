package com.area

import android.app.Application
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.area.api.ApiClient
import com.area.auth.AuthService
import com.area.auth.DeviceStore
import com.area.auth.Session
import com.area.login.LoginViewModel
import com.area.workflows.WorkflowsApi
import com.area.workflows.WorkflowsViewModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class AreaApplication : Application() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    private val client by lazy { ApiClient(BuildConfig.SERVER_URL) }
    val session by lazy { Session(AuthService(client), DeviceStore(this), scope) }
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
        WorkflowsViewModel(app.workflows, app.session)
    }
}

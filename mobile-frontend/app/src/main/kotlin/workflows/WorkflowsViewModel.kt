package com.hooked.workflows

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

import com.hooked.api.ApiException
import com.hooked.api.userMessage
import com.hooked.auth.Session
import com.hooked.auth.SessionState

data class WorkflowsUiState(
    val workflows: List<Workflow>? = null,
    val serviceNames: Map<String, String> = emptyMap(),
    val busy: Set<String> = emptySet(),
    val error: String? = null,
) {
    fun serviceName(id: String): String = serviceNames[id] ?: id
}

class WorkflowsViewModel(
    private val api: WorkflowsApi,
    private val session: Session,
) : ViewModel() {

    private val _state = MutableStateFlow(WorkflowsUiState())
    val state: StateFlow<WorkflowsUiState> = _state.asStateFlow()

    private var loading: Job? = null

    init {
        viewModelScope.launch {
            session.state.collect {
                if (it is SessionState.SignedOut) {
                    loading?.cancel()
                    _state.value = WorkflowsUiState()
                }
            }
        }
    }

    fun load() {
        loading?.cancel()
        loading = viewModelScope.launch {
            _state.update { it.copy(error = null) }
            try {
                val workflows = api.list()
                _state.update { it.copy(workflows = workflows) }
                if (_state.value.serviceNames.isEmpty()) loadServiceNames()
            } catch (error: ApiException) {
                showError(error)
            }
        }
    }

    fun setEnabled(workflow: Workflow, enabled: Boolean) {
        if (workflow.id in _state.value.busy) return
        _state.update { it.copy(busy = it.busy + workflow.id, error = null) }
        viewModelScope.launch {
            try {
                api.setEnabled(workflow.id, enabled)
                _state.update { state ->
                    state.copy(workflows = state.workflows?.map {
                        if (it.id == workflow.id) it.copy(enabled = enabled) else it
                    })
                }
                load()
            } catch (error: ApiException) {
                showError(error)
            } finally {
                _state.update { it.copy(busy = it.busy - workflow.id) }
            }
        }
    }

    fun dismissError() = _state.update { it.copy(error = null) }

    private suspend fun loadServiceNames() {
        try {
            val names = api.serviceNames()
            _state.update { it.copy(serviceNames = names) }
        } catch (_: ApiException) {
        }
    }

    private fun showError(error: ApiException) {
        if (session.state.value is SessionState.SignedOut) return
        _state.update { it.copy(error = error.userMessage(it::serviceName)) }
    }
}

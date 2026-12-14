package com.hooked.workflows

import kotlinx.serialization.Serializable

import com.hooked.api.ApiClient
import com.hooked.api.apiJson
import com.hooked.api.decodeAnswer
import com.hooked.auth.Session

@Serializable
data class WorkflowTrigger(val service: String, val action: String)

@Serializable
data class Workflow(
    val id: String,
    val name: String,
    val enabled: Boolean,
    val trigger: WorkflowTrigger,
    val services: List<String>,
)

@Serializable
private data class Catalog(val services: List<CatalogService>)

@Serializable
private data class CatalogService(val id: String, val name: String)

@Serializable
private data class EnabledBody(val enabled: Boolean)

class WorkflowsApi(private val client: ApiClient, private val session: Session) {

    suspend fun list(): List<Workflow> = session.authorized { token ->
        val answer = client.send("GET", "/workflows", accessToken = token)
        decodeAnswer<List<Workflow>>(answer)
    }

    suspend fun setEnabled(id: String, enabled: Boolean) {
        val body = apiJson.encodeToString(EnabledBody(enabled))
        session.authorized { token -> client.send("PATCH", "/workflows/$id", body, token) }
    }

    suspend fun serviceNames(): Map<String, String> =
        decodeAnswer<Catalog>(client.send("GET", "/catalog"))
            .services.associate { it.id to it.name }
}

package com.area.workflows

import com.area.api.ApiClient
import com.area.api.apiJson
import com.area.api.decodeAnswer
import com.area.auth.Session
import kotlinx.serialization.Serializable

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

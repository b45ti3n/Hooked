package com.hooked.auth

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext

interface RefreshTokenStore {
    suspend fun load(): String?
    suspend fun save(refreshToken: String)
    suspend fun clear()
}

private val Context.dataStore by preferencesDataStore(name = "session")

class DeviceStore(context: Context) : RefreshTokenStore {
    private val store = context.applicationContext.dataStore
    private val crypto = KeystoreCrypto()

    override suspend fun load(): String? = withContext(Dispatchers.IO) {
        store.data.first()[REFRESH_TOKEN]?.let(crypto::decrypt)
    }

    override suspend fun save(refreshToken: String) = withContext(Dispatchers.IO) {
        val encrypted = crypto.encrypt(refreshToken)
        store.edit { it[REFRESH_TOKEN] = encrypted }
        Unit
    }

    override suspend fun clear() {
        store.edit { it.remove(REFRESH_TOKEN) }
    }

    private companion object {
        val REFRESH_TOKEN = stringPreferencesKey("refresh_token")
    }
}

package fr.grinchtv.app.data

import android.content.Context
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

class LocalStore(context: Context) {
    private val prefs = context.getSharedPreferences("grinchtv_store", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }

    fun loadHistory(): List<HistoryItem> = runCatching {
        val raw = prefs.getString(KEY_HISTORY, null) ?: return emptyList()
        json.decodeFromString<List<HistoryItem>>(raw).sortedByDescending { it.updatedAt }
    }.getOrDefault(emptyList())

    fun saveHistoryItem(item: HistoryItem) {
        val updated = buildList {
            add(item.copy(updatedAt = System.currentTimeMillis()))
            addAll(loadHistory().filterNot { it.id == item.id && it.type == item.type })
        }.take(60)
        prefs.edit().putString(KEY_HISTORY, json.encodeToString(updated)).apply()
    }

    fun removeHistoryItem(type: String, id: Int) {
        val updated = loadHistory().filterNot { it.id == id && it.type == type }
        prefs.edit().putString(KEY_HISTORY, json.encodeToString(updated)).apply()
    }

    fun loadWatchlist(): List<WatchlistItem> = runCatching {
        val raw = prefs.getString(KEY_WATCHLIST, null) ?: return emptyList()
        json.decodeFromString<List<WatchlistItem>>(raw).sortedByDescending { it.addedAt }
    }.getOrDefault(emptyList())

    fun toggleWatchlist(item: WatchlistItem): List<WatchlistItem> {
        val current = loadWatchlist()
        val exists = current.any { it.id == item.id && it.type == item.type }
        val updated = if (exists) {
            current.filterNot { it.id == item.id && it.type == item.type }
        } else {
            listOf(item.copy(addedAt = System.currentTimeMillis())) + current
        }
        prefs.edit().putString(KEY_WATCHLIST, json.encodeToString(updated)).apply()
        return updated
    }

    fun loadWatchedEpisodes(tvId: Int): Set<String> =
        prefs.getStringSet("${KEY_WATCHED_PREFIX}$tvId", emptySet())?.toSet() ?: emptySet()

    fun toggleWatchedEpisode(tvId: Int, season: Int, episode: Int): Set<String> {
        val key = "s${season}e$episode"
        val current = loadWatchedEpisodes(tvId).toMutableSet()
        if (!current.add(key)) current.remove(key)
        prefs.edit().putStringSet("${KEY_WATCHED_PREFIX}$tvId", current).apply()
        return current
    }

    fun loadSettings(): AppSettings = runCatching {
        val raw = prefs.getString(KEY_SETTINGS, null) ?: return AppSettings()
        json.decodeFromString<AppSettings>(raw)
    }.getOrDefault(AppSettings())

    fun saveSettings(settings: AppSettings) {
        prefs.edit().putString(KEY_SETTINGS, json.encodeToString(settings)).apply()
    }

    companion object {
        private const val KEY_HISTORY = "history_v1"
        private const val KEY_WATCHLIST = "watchlist_v1"
        private const val KEY_SETTINGS = "settings_v1"
        private const val KEY_WATCHED_PREFIX = "watched_tv_"
    }
}

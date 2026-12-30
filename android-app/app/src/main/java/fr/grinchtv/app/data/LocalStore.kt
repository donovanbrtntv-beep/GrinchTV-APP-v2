package fr.grinchtv.app.data

import android.content.Context
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

class LocalStore(context: Context) {
    private val prefs = context.getSharedPreferences("grinchtv_native_v1", Context.MODE_PRIVATE)
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val healthLock = Any()
    private var healthCache: MutableMap<String, StreamHealthEntry>? = null

    fun loadWatchlist(): List<WatchlistItem> = readJson("watchlist", emptyList())
    fun saveWatchlist(items: List<WatchlistItem>) = writeJson("watchlist", items.take(200))

    fun loadHistory(): List<WatchHistoryItem> = readJson("history", emptyList())
    fun saveHistory(items: List<WatchHistoryItem>) = writeJson("history", items.take(30))

    fun loadTvFavorites(): List<String> = readJson("tv_favorites", emptyList())
    fun saveTvFavorites(ids: List<String>) = writeJson("tv_favorites", ids.distinct().take(200))

    fun loadWatchedEpisodes(): Map<Int, List<String>> = readJson("watched_episodes", emptyMap())
    fun saveWatchedEpisodes(map: Map<Int, List<String>>) = writeJson("watched_episodes", map)

    fun loadEpisodeProgress(): Map<Int, Map<String, Int>> = readJson("episode_progress", emptyMap())
    fun saveEpisodeProgress(map: Map<Int, Map<String, Int>>) = writeJson("episode_progress", map)

    fun loadEpisodeDurations(): Map<Int, Map<String, Int>> = readJson("episode_durations", emptyMap())
    fun saveEpisodeDurations(map: Map<Int, Map<String, Int>>) = writeJson("episode_durations", map)

    fun loadStreamConfig(): StreamConfig {
        val loaded = readJson("stream_config", StreamConfig())
        val fallbackKey = fr.grinchtv.app.BuildConfig.BLINKFLUX_API_KEY.trim().ifEmpty { DEFAULT_BLINKFLUX_API_KEY }
        return loaded.copy(
            heiwaBaseUrl = loaded.heiwaBaseUrl.trim().trimEnd('/').ifEmpty { DEFAULT_HEIWA_BASE_URL },
            blinkFluxBaseUrl = loaded.blinkFluxBaseUrl.trim().trimEnd('/').ifEmpty { DEFAULT_BLINKFLUX_BASE_URL },
            blinkFluxApiKey = loaded.blinkFluxApiKey.trim().ifEmpty { fallbackKey },
            moviezBaseUrl = loaded.moviezBaseUrl.trim().trimEnd('/').ifEmpty { DEFAULT_MOVIEZ_BASE_URL },
            nyxoraBaseUrl = loaded.nyxoraBaseUrl.trim().trimEnd('/').ifEmpty { DEFAULT_NYXORA_BASE_URL }
        )
    }

    fun saveStreamConfig(config: StreamConfig) = writeJson("stream_config", config)

    fun loadSession(): SessionState? {
        val raw = prefs.getString("session", null) ?: return null
        return runCatching { json.decodeFromString<SessionState>(raw) }.getOrNull()
    }

    fun saveSession(session: SessionState?) {
        if (session == null) {
            prefs.edit().remove("session").apply()
        } else {
            prefs.edit().putString("session", json.encodeToString(session)).apply()
        }
    }

    // Stream health management (identical semantics to web streamHealth.ts)
    private fun getHealthMap(): MutableMap<String, StreamHealthEntry> {
        healthCache?.let { return it }
        val loaded = readJson<Map<String, StreamHealthEntry>>("stream_health", emptyMap()).toMutableMap()
        healthCache = loaded
        return loaded
    }

    private fun persistHealthMap(map: MutableMap<String, StreamHealthEntry>) {
        if (map.size > 600) {
            val toRemove = map.entries.sortedBy { it.value.updatedAt }.take(map.size - 600)
            toRemove.forEach { map.remove(it.key) }
        }
        writeJson("stream_health", map.toMap())
    }

    fun getStreamHealthStatus(url: String): StreamHealthStatus {
        if (url.isBlank()) return StreamHealthStatus.UNKNOWN
        val now = System.currentTimeMillis()
        synchronized(healthLock) {
            val map = getHealthMap()
            val entry = map[url] ?: return StreamHealthStatus.UNKNOWN
            if (entry.status == "demoted") {
                if (entry.demotedUntil > now) return StreamHealthStatus.DEMOTED
                map.remove(url)
                persistHealthMap(map)
                return StreamHealthStatus.UNKNOWN
            }
            return if (entry.status == "ok") StreamHealthStatus.OK else StreamHealthStatus.UNKNOWN
        }
    }

    fun recordStreamHealthy(url: String): Boolean {
        if (url.isBlank()) return false
        val now = System.currentTimeMillis()
        synchronized(healthLock) {
            val map = getHealthMap()
            val prev = map[url]?.status
            map[url] = StreamHealthEntry(
                status = "ok",
                failureStrikes = 0,
                timeoutStrikes = 0,
                lastOkAt = now,
                updatedAt = now
            )
            persistHealthMap(map)
            return prev != "ok"
        }
    }

    fun recordStreamFailure(url: String, kind: StreamFailureKind): Boolean {
        if (url.isBlank()) return false
        val now = System.currentTimeMillis()
        synchronized(healthLock) {
            val map = getHealthMap()
            val existing = map[url]
            val wasDemoted = existing?.status == "demoted" && existing.demotedUntil > now
            val next = when (kind) {
                StreamFailureKind.HTTP_HARD -> StreamHealthEntry(
                    status = "demoted",
                    demotedUntil = now + 3 * 60 * 60_000L,
                    failureStrikes = (existing?.failureStrikes ?: 0) + 1,
                    timeoutStrikes = 0,
                    updatedAt = now
                )
                StreamFailureKind.TIMEOUT -> {
                    val strikes = (existing?.timeoutStrikes ?: 0) + 1
                    if (strikes >= 3) {
                        StreamHealthEntry(
                            status = "demoted",
                            demotedUntil = now + 60 * 60_000L,
                            failureStrikes = existing?.failureStrikes ?: 0,
                            timeoutStrikes = strikes,
                            updatedAt = now
                        )
                    } else {
                        StreamHealthEntry(
                            status = if (existing?.status == "ok") "ok" else "suspect",
                            failureStrikes = existing?.failureStrikes ?: 0,
                            timeoutStrikes = strikes,
                            lastOkAt = existing?.lastOkAt ?: 0L,
                            updatedAt = now
                        )
                    }
                }
                StreamFailureKind.HTTP_BLOCKED, StreamFailureKind.FATAL -> {
                    val strikes = (existing?.failureStrikes ?: 0) + 1
                    if (strikes >= 2) {
                        StreamHealthEntry(
                            status = "demoted",
                            demotedUntil = now + 2 * 60 * 60_000L,
                            failureStrikes = strikes,
                            timeoutStrikes = existing?.timeoutStrikes ?: 0,
                            updatedAt = now
                        )
                    } else {
                        StreamHealthEntry(
                            status = if (existing?.status == "ok") "ok" else "suspect",
                            failureStrikes = strikes,
                            timeoutStrikes = existing?.timeoutStrikes ?: 0,
                            lastOkAt = existing?.lastOkAt ?: 0L,
                            updatedAt = now
                        )
                    }
                }
            }
            map[url] = next
            persistHealthMap(map)
            return next.status == "demoted" && !wasDemoted
        }
    }

    fun sortStreamsByHealth(streams: List<IptvStreamSource>): List<IptvStreamSource> {
        if (streams.size <= 1) return streams
        val active = mutableListOf<IptvStreamSource>()
        val demoted = mutableListOf<IptvStreamSource>()
        for (s in streams) {
            if (getStreamHealthStatus(s.url) == StreamHealthStatus.DEMOTED) {
                demoted.add(s)
            } else {
                active.add(s)
            }
        }
        return if (demoted.isEmpty()) streams else active + demoted
    }

    fun clearChannelHealth(urls: List<String>) {
        synchronized(healthLock) {
            val map = getHealthMap()
            var changed = false
            urls.forEach {
                if (map.remove(it) != null) changed = true
            }
            if (changed) persistHealthMap(map)
        }
    }

    fun estimateDelayMs(url: String?): Long {
        if (url.isNullOrBlank()) return 20_000L
        val lower = url.lowercase()
        return when {
            lower.contains("vavoo.to") || lower.contains("workers.dev") || lower.contains("resolver.php") -> 30_000L
            lower.startsWith("http://") -> 25_000L
            lower.contains("cdn-redge.media") || lower.contains("amagi.tv") || lower.contains("cloudfront.net") -> 12_000L
            else -> 20_000L
        }
    }

    private inline fun <reified T> readJson(key: String, fallback: T): T {
        val raw = prefs.getString(key, null) ?: return fallback
        return runCatching { json.decodeFromString<T>(raw) }.getOrElse { fallback }
    }

    private inline fun <reified T> writeJson(key: String, value: T) {
        runCatching {
            prefs.edit().putString(key, json.encodeToString(value)).apply()
        }
    }

    companion object {
        fun makeEpisodeKey(season: Int, episode: Int): String =
            "${season.coerceAtLeast(1)}x${episode.coerceAtLeast(1)}"
    }
}

package fr.grinchtv.app.data

import fr.grinchtv.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class TmdbRepository {
    private val json = Json { ignoreUnknownKeys = true }
    private val client = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .callTimeout(20, TimeUnit.SECONDS)
        .build()

    private data class CacheEntry(val expiresAt: Long, val body: String)
    private val cache = ConcurrentHashMap<String, CacheEntry>()

    private val apiKey: String
        get() = BuildConfig.TMDB_API_KEY.trim()

    val isConfigured: Boolean
        get() = apiKey.isNotEmpty()

    private suspend fun get(endpoint: String, params: Map<String, String> = emptyMap()): String =
        withContext(Dispatchers.IO) {
            if (apiKey.isEmpty()) {
                throw IllegalStateException("Clé TMDB_API_KEY absente de ce build APK.")
            }
            val builder = "https://api.themoviedb.org/3/$endpoint".toHttpUrlOrNull()?.newBuilder()
                ?: throw IllegalArgumentException("URL TMDB invalide")
            builder.addQueryParameter("api_key", apiKey)
            if (!params.containsKey("language")) {
                builder.addQueryParameter("language", "fr-FR")
            }
            params.forEach { (k, v) -> builder.addQueryParameter(k, v) }
            val url = builder.build().toString()
            val hit = cache[url]
            if (hit != null && hit.expiresAt > System.currentTimeMillis()) {
                return@withContext hit.body
            }
            val req = Request.Builder()
                .url(url)
                .header("Accept", "application/json")
                .header("User-Agent", "GrinchTV-Android/${BuildConfig.VERSION_NAME}")
                .build()
            client.newCall(req).execute().use { resp ->
                val body = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException("Erreur TMDB (${resp.code})")
                }
                if (cache.size > 300) cache.clear()
                cache[url] = CacheEntry(System.currentTimeMillis() + 10 * 60_000L, body)
                body
            }
        }

    private fun todayIso(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

    suspend fun fetchTrending(page: Int = 1): List<TmdbMedia> {
        val raw = get("trending/all/week", mapOf("page" to page.toString()))
        val parsed = json.decodeFromString<TmdbListResponse>(raw)
        return parsed.results.filter { it.media_type == "movie" || it.media_type == "tv" }
    }

    suspend fun fetchMoviesCategory(category: String, page: Int = 1): TmdbListResponse {
        val raw = get("movie/$category", mapOf("page" to page.toString(), "region" to "FR"))
        val parsed = json.decodeFromString<TmdbListResponse>(raw)
        return parsed.copy(results = parsed.results.map { it.copy(media_type = "movie") })
    }

    suspend fun fetchSeriesCategory(category: String, page: Int = 1): TmdbListResponse {
        val raw = get("tv/$category", mapOf("page" to page.toString()))
        val parsed = json.decodeFromString<TmdbListResponse>(raw)
        return parsed.copy(results = parsed.results.map { it.copy(media_type = "tv") })
    }

    suspend fun fetchGenres(type: String): List<TmdbGenre> {
        val raw = get("genre/$type/list")
        val obj = json.parseToJsonElement(raw).jsonObject
        val arr = obj["genres"]?.jsonArray ?: return emptyList()
        return arr.map {
            json.decodeFromString<TmdbGenre>(it.toString())
        }
    }

    suspend fun discoverMedia(
        type: String,
        page: Int = 1,
        genreId: Int? = null,
        providerId: Int? = null,
        animeOnly: Boolean = false,
        sortBy: String = "popularity.desc"
    ): TmdbListResponse {
        val isRecent = sortBy == "recent_popular" || sortBy == "recent"
        val dateSort = if (type == "tv") "first_air_date.desc" else "primary_release_date.desc"
        val today = todayIso()

        val q = mutableMapOf(
            "page" to page.toString(),
            "sort_by" to if (isRecent) dateSort else sortBy,
            "include_adult" to "false"
        )
        if (isRecent) {
            if (type == "movie") q["primary_release_date.lte"] = today
            else q["first_air_date.lte"] = today
            q["vote_count.gte"] = when {
                type == "movie" -> "50"
                animeOnly -> "20"
                else -> "30"
            }
        } else if (sortBy == "vote_average.desc") {
            q["vote_count.gte"] = when {
                type == "movie" -> "250"
                animeOnly -> "80"
                else -> "120"
            }
        }
        if (animeOnly) {
            val g = linkedSetOf("16")
            if (genreId != null && genreId != 16) g.add(genreId.toString())
            q["with_genres"] = g.joinToString(",")
            q["with_original_language"] = "ja"
        } else if (genreId != null) {
            q["with_genres"] = genreId.toString()
        }
        if (providerId != null) {
            q["watch_region"] = "FR"
            q["with_watch_providers"] = providerId.toString()
        }

        val raw = get("discover/$type", q)
        val parsed = json.decodeFromString<TmdbListResponse>(raw)
        val filtered = parsed.results.filter {
            if (!isRecent) true else {
                val d = if (type == "tv") it.first_air_date else it.release_date
                !d.isNullOrBlank() && d <= today
            }
        }.map { it.copy(media_type = type) }
        return parsed.copy(results = filtered)
    }

    suspend fun searchMulti(query: String, page: Int = 1): List<TmdbMedia> {
        val clean = query.trim()
        if (clean.isEmpty()) return emptyList()
        val raw = get("search/multi", mapOf("query" to clean, "page" to page.toString(), "include_adult" to "false"))
        val parsed = json.decodeFromString<TmdbListResponse>(raw)
        return parsed.results.filter { it.media_type == "movie" || it.media_type == "tv" }
    }

    suspend fun fetchMediaDetails(type: String, id: Int): TmdbMediaDetails {
        val raw = get("$type/$id", mapOf("append_to_response" to "credits,recommendations,similar"))
        val parsed = json.decodeFromString<TmdbMediaDetails>(raw)
        return parsed.copy(
            media_type = type,
            recommendations = parsed.recommendations?.copy(
                results = parsed.recommendations.results.map { it.copy(media_type = type) }
            ),
            similar = parsed.similar?.copy(
                results = parsed.similar.results.map { it.copy(media_type = type) }
            )
        )
    }

    suspend fun fetchSeasonEpisodes(tvId: Int, seasonNumber: Int): List<TmdbEpisode> {
        val raw = get("tv/$tvId/season/$seasonNumber")
        val obj = json.parseToJsonElement(raw).jsonObject
        val arr = obj["episodes"]?.jsonArray ?: return emptyList()
        return arr.map { json.decodeFromString<TmdbEpisode>(it.toString()) }
    }

    suspend fun fetchCollectionParts(collectionId: Int): Pair<String, List<TmdbMedia>> {
        val raw = get("collection/$collectionId")
        val obj = json.parseToJsonElement(raw).jsonObject
        val name = obj["name"]?.jsonPrimitive?.content.orEmpty()
        val today = todayIso()
        val parts = obj["parts"]?.jsonArray?.mapNotNull {
            runCatching { json.decodeFromString<TmdbMedia>(it.toString()) }.getOrNull()
        }?.filter { !it.release_date.isNullOrBlank() && it.release_date <= today }
            ?.sortedBy { it.release_date.orEmpty() }
            ?.map { it.copy(media_type = "movie") }
            ?: emptyList()
        return name to parts
    }

    suspend fun fetchTrailer(type: String, id: Int): TmdbVideo? {
        for (lang in listOf("fr-FR", "en-US")) {
            val best = runCatching {
                val raw = get("$type/$id/videos", mapOf("language" to lang))
                val obj = json.parseToJsonElement(raw).jsonObject
                val vids = obj["results"]?.jsonArray?.mapNotNull {
                    runCatching { json.decodeFromString<TmdbVideo>(it.toString()) }.getOrNull()
                } ?: emptyList()
                vids.filter { it.site.equals("YouTube", true) && it.key.isNotBlank() }
                    .sortedByDescending {
                        (if (it.type == "Trailer") 10 else if (it.type == "Teaser") 5 else 0) +
                            (if (it.official) 2 else 0)
                    }.firstOrNull()
            }.getOrNull()
            if (best != null) return best
        }
        return null
    }

    suspend fun fetchPersonDetails(personId: Int): TmdbPersonDetails {
        val raw = get("person/$personId", mapOf("append_to_response" to "combined_credits"))
        val obj = json.parseToJsonElement(raw).jsonObject
        val combined = obj["combined_credits"]?.jsonObject
        val all = buildList {
            combined?.get("cast")?.jsonArray?.forEach { add(it) }
            combined?.get("crew")?.jsonArray?.forEach { add(it) }
        }
        val byKey = LinkedHashMap<String, TmdbMedia>()
        for (el in all) {
            val item = runCatching { json.decodeFromString<TmdbMedia>(el.toString()) }.getOrNull() ?: continue
            if (item.media_type != "movie" && item.media_type != "tv") continue
            val key = "${item.media_type}-${item.id}"
            if (!byKey.containsKey(key)) byKey[key] = item
        }
        return TmdbPersonDetails(
            id = obj["id"]?.jsonPrimitive?.content?.toIntOrNull() ?: personId,
            name = obj["name"]?.jsonPrimitive?.content.orEmpty(),
            biography = obj["biography"]?.jsonPrimitive?.content.orEmpty(),
            birthday = (obj["birthday"] as? JsonPrimitive)?.content?.takeIf { it != "null" },
            place_of_birth = (obj["place_of_birth"] as? JsonPrimitive)?.content?.takeIf { it != "null" },
            known_for_department = obj["known_for_department"]?.jsonPrimitive?.content.orEmpty(),
            profile_path = (obj["profile_path"] as? JsonPrimitive)?.content?.takeIf { it != "null" },
            credits = byKey.values.sortedByDescending { it.popularity }.take(48)
        )
    }

    suspend fun checkAvailability(
        source: PlayerSource,
        target: PlaybackTarget,
        config: StreamConfig
    ): Boolean = withContext(Dispatchers.IO) {
        when (source) {
            PlayerSource.HEIWA -> runCatching {
                val base = config.heiwaBaseUrl.trimEnd('/')
                val req = Request.Builder()
                    .url("$base/api/v1/media/${target.type}/${target.id}")
                    .header("Accept", "application/json")
                    .header("X-Requested-With", "heiwa-web")
                    .build()
                client.newCall(req).execute().use { r ->
                    if (!r.isSuccessful) return@use false
                    val obj = json.parseToJsonElement(r.body?.string().orEmpty()).jsonObject
                    obj["hasLinks"]?.jsonPrimitive?.booleanOrNull == true
                }
            }.getOrDefault(false)

            PlayerSource.BLINKFLUX -> runCatching {
                val route = if (target.type == "movie") "movies/${target.id}"
                else "series/${target.id}/${target.season.coerceAtLeast(1)}/${target.episode.coerceAtLeast(1)}"
                val url = "${config.blinkFluxBaseUrl.trimEnd('/')}?route=$route&api_key=${config.blinkFluxApiKey}"
                val req = Request.Builder().url(url).build()
                client.newCall(req).execute().use { r ->
                    if (!r.isSuccessful) return@use false
                    val obj = json.parseToJsonElement(r.body?.string().orEmpty()).jsonObject
                    obj["success"]?.jsonPrimitive?.booleanOrNull == true
                }
            }.getOrDefault(false)

            PlayerSource.MOVIEZ -> runCatching {
                val base = config.moviezBaseUrl.trimEnd('/')
                val path = if (target.type == "movie") "/${target.id}?lang=vf"
                else "/serie/${target.id}/${target.season.coerceAtLeast(1)}/${target.episode.coerceAtLeast(1)}?lang=vf"
                val req = Request.Builder()
                    .url("$base$path")
                    .header("Referer", "$base/")
                    .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
                    .build()
                client.newCall(req).execute().use { r ->
                    r.isSuccessful && (r.body?.string()?.contains("window.P2") == true)
                }
            }.getOrDefault(false)

            PlayerSource.NYXORA -> true
        }
    }

    suspend fun sendDiscordRequest(target: RequestModalTarget, note: String): Result<Unit> =
        withContext(Dispatchers.IO) {
            val webhook = BuildConfig.DISCORD_WEBHOOK_URL.trim()
            if (webhook.isEmpty()) {
                return@withContext Result.failure(IllegalStateException("Webhook Discord non configuré sur cet APK."))
            }
            val tmdbUrl = if (target.type == "movie") "https://www.themoviedb.org/movie/${target.id}"
            else "https://www.themoviedb.org/tv/${target.id}"
            val label = if (target.type == "movie") "Film" else "Série / Animé"
            val desc = buildString {
                appendLine("**$label** : ${target.title}")
                if (target.year.isNotBlank()) appendLine("**Année** : ${target.year}")
                appendLine("**TMDB ID** : ${target.id}")
                if (target.seasonNumber != null && target.episodes.isNotEmpty()) {
                    appendLine("**Saison ${target.seasonNumber}** : Épisodes ${target.episodes.joinToString(", ")}")
                }
                if (target.releaseDateFr.isNotBlank()) appendLine("**Sortie FR** : ${target.releaseDateFr}")
                appendLine("**Lien** : $tmdbUrl")
                if (note.isNotBlank()) appendLine("**Précision** : ${note.take(300)}")
            }
            val embed = JsonObject(
                mapOf(
                    "title" to JsonPrimitive("Nouvelle demande GrinchTV"),
                    "description" to JsonPrimitive(desc),
                    "color" to JsonPrimitive(0x65C429)
                )
            )
            val payload = JsonObject(
                mapOf(
                    "username" to JsonPrimitive("GrinchTV Demandes"),
                    "embeds" to JsonArray(listOf(embed))
                )
            ).toString()
            runCatching {
                val req = Request.Builder()
                    .url(webhook)
                    .post(payload.toRequestBody("application/json; charset=utf-8".toMediaType()))
                    .build()
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) throw IllegalStateException("Erreur d'envoi (${resp.code})")
                }
            }
        }
}

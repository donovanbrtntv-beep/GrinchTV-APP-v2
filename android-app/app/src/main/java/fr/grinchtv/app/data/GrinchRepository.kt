package fr.grinchtv.app.data

import fr.grinchtv.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class GrinchRepository(private val store: LocalStore) {
    private val json = Json { ignoreUnknownKeys = true }
    private val http = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    private val noRedirectHttp = http.newBuilder()
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private val statusCache = ConcurrentHashMap<String, Pair<Long, MediaStatus>>()
    private val camQualityRegex = Regex(
        "^(cam|hdcam|ts|hdts|telesync|telecine|tc|scr|dvdscr|r5|workprint|cinema)$",
        RegexOption.IGNORE_CASE
    )
    private val allowedWebhookHosts = setOf(
        "discord.com",
        "discordapp.com",
        "canary.discord.com",
        "ptb.discord.com"
    )
    private val parisTz = TimeZone.getTimeZone("Europe/Paris")
    private val isoFormat
        get() = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = parisTz }
    private val compactFrFormat
        get() = SimpleDateFormat("dd/MM/yyyy", Locale.FRANCE).apply { timeZone = parisTz }
    private val fullFrFormat
        get() = SimpleDateFormat("d MMMM yyyy", Locale.FRANCE).apply { timeZone = parisTz }

    private fun effectiveTmdbKey(): String {
        val custom = store.loadSettings().customTmdbKey.trim()
        return custom.ifEmpty { BuildConfig.TMDB_API_KEY.trim() }
    }

    fun hasTmdbKey(): Boolean = effectiveTmdbKey().isNotEmpty()

    private fun effectiveBlinkFluxKey(): String {
        val custom = store.loadSettings().blinkFluxApiKey.trim()
        return custom.ifEmpty { BuildConfig.BLINKFLUX_API_KEY.trim() }
    }

    private fun tmdbGet(path: String, query: Map<String, String> = emptyMap()): JsonObject? {
        val apiKey = effectiveTmdbKey()
        if (apiKey.isEmpty()) return null
        val urlBuilder = "https://api.themoviedb.org/3/$path".toHttpUrlOrNull()?.newBuilder() ?: return null
        urlBuilder.addQueryParameter("api_key", apiKey)
        if (!query.containsKey("language")) {
            urlBuilder.addQueryParameter("language", "fr-FR")
        }
        query.forEach { (k, v) -> urlBuilder.addQueryParameter(k, v) }
        val req = Request.Builder()
            .url(urlBuilder.build())
            .header("Accept", "application/json")
            .build()
        return runCatching {
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return null
                val body = resp.body?.string() ?: return null
                json.parseToJsonElement(body).jsonObject
            }
        }.getOrNull()
    }

    private fun parseMediaList(arr: JsonArray?, fallbackType: String): List<MediaItem> {
        if (arr == null) return emptyList()
        return arr.mapNotNull { el ->
            val obj = runCatching { el.jsonObject }.getOrNull() ?: return@mapNotNull null
            val mediaTypeStr = obj["media_type"]?.jsonPrimitive?.content ?: fallbackType
            if (mediaTypeStr != "movie" && mediaTypeStr != "tv") return@mapNotNull null
            val id = obj["id"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null
            val title = obj["title"]?.jsonPrimitive?.content
                ?: obj["name"]?.jsonPrimitive?.content
                ?: obj["original_title"]?.jsonPrimitive?.content
                ?: obj["original_name"]?.jsonPrimitive?.content
                ?: return@mapNotNull null
            val releaseDate = obj["release_date"]?.jsonPrimitive?.content
                ?: obj["first_air_date"]?.jsonPrimitive?.content
                ?: ""
            val genres = obj["genre_ids"]?.jsonArray?.mapNotNull { it.jsonPrimitive.intOrNull }.orEmpty()
            val originCountries = obj["origin_country"]?.jsonArray?.mapNotNull { it.jsonPrimitive.content }.orEmpty()
            val origLang = obj["original_language"]?.jsonPrimitive?.content.orEmpty()
            val isAnime = mediaTypeStr == "tv" && (genres.contains(16) && (origLang == "ja" || originCountries.contains("JP")))
            MediaItem(
                id = id,
                type = mediaTypeStr,
                title = title,
                posterPath = obj["poster_path"]?.jsonPrimitive?.content?.takeIf { it != "null" },
                backdropPath = obj["backdrop_path"]?.jsonPrimitive?.content?.takeIf { it != "null" },
                releaseDate = releaseDate,
                voteAverage = obj["vote_average"]?.jsonPrimitive?.doubleOrNull ?: 0.0,
                overview = obj["overview"]?.jsonPrimitive?.content.orEmpty(),
                isAnime = isAnime
            )
        }
    }

    suspend fun loadHomeFeed(): HomeFeed = withContext(Dispatchers.IO) {
        coroutineScope {
            val trending = async { parseMediaList(tmdbGet("trending/movie/week")?.get("results")?.jsonArray, "movie") }
            val series = async { parseMediaList(tmdbGet("tv/popular")?.get("results")?.jsonArray, "tv") }
            val anime = async {
                parseMediaList(
                    tmdbGet(
                        "discover/tv",
                        mapOf(
                            "with_genres" to "16",
                            "with_original_language" to "ja",
                            "sort_by" to "popularity.desc"
                        )
                    )?.get("results")?.jsonArray,
                    "tv"
                )
            }
            val frCinema = async {
                parseMediaList(
                    tmdbGet(
                        "discover/movie",
                        mapOf(
                            "with_original_language" to "fr",
                            "sort_by" to "popularity.desc"
                        )
                    )?.get("results")?.jsonArray,
                    "movie"
                )
            }
            val top = async { parseMediaList(tmdbGet("movie/top_rated")?.get("results")?.jsonArray, "movie") }
            HomeFeed(
                trendingMovies = trending.await(),
                popularSeries = series.await(),
                anime = anime.await(),
                frenchCinema = frCinema.await(),
                topRated = top.await()
            )
        }
    }

    suspend fun search(query: String): List<MediaItem> = withContext(Dispatchers.IO) {
        val clean = query.trim()
        if (clean.length < 2) return@withContext emptyList()
        val data = tmdbGet("search/multi", mapOf("query" to clean, "include_adult" to "false"))
        parseMediaList(data?.get("results")?.jsonArray, "movie")
    }

    suspend fun loadDetails(type: MediaType, id: Int): MediaDetails? = withContext(Dispatchers.IO) {
        val obj = tmdbGet(
            "${type.apiValue}/$id",
            mapOf("append_to_response" to "credits,recommendations")
        ) ?: return@withContext null

        val title = obj["title"]?.jsonPrimitive?.content
            ?: obj["name"]?.jsonPrimitive?.content
            ?: return@withContext null
        val releaseDate = obj["release_date"]?.jsonPrimitive?.content
            ?: obj["first_air_date"]?.jsonPrimitive?.content
            ?: ""
        val genres = obj["genres"]?.jsonArray?.mapNotNull {
            runCatching { it.jsonObject["name"]?.jsonPrimitive?.content }.getOrNull()
        }.orEmpty()
        val originCountries = obj["origin_country"]?.jsonArray?.mapNotNull {
            it.jsonPrimitive.content
        }.orEmpty()
        val origLang = obj["original_language"]?.jsonPrimitive?.content.orEmpty()
        val isAnime = type == MediaType.TV &&
            (genres.any { it.equals("Animation", ignoreCase = true) } &&
                (origLang == "ja" || originCountries.contains("JP")))

        val seasons = obj["seasons"]?.jsonArray?.mapNotNull { el ->
            val s = runCatching { el.jsonObject }.getOrNull() ?: return@mapNotNull null
            val num = s["season_number"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null
            if (num < 1) return@mapNotNull null
            SeasonSummary(
                seasonNumber = num,
                name = s["name"]?.jsonPrimitive?.content ?: "Saison $num",
                episodeCount = s["episode_count"]?.jsonPrimitive?.intOrNull ?: 0
            )
        }.orEmpty()

        val cast = obj["credits"]?.jsonObject?.get("cast")?.jsonArray?.take(12)?.mapNotNull { el ->
            val c = runCatching { el.jsonObject }.getOrNull() ?: return@mapNotNull null
            val cid = c["id"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null
            val cname = c["name"]?.jsonPrimitive?.content ?: return@mapNotNull null
            CastMember(
                id = cid,
                name = cname,
                character = c["character"]?.jsonPrimitive?.content.orEmpty(),
                profilePath = c["profile_path"]?.jsonPrimitive?.content?.takeIf { it != "null" }
            )
        }.orEmpty()

        val recs = parseMediaList(
            obj["recommendations"]?.jsonObject?.get("results")?.jsonArray,
            type.apiValue
        ).take(14)

        val item = MediaItem(
            id = id,
            type = type.apiValue,
            title = title,
            posterPath = obj["poster_path"]?.jsonPrimitive?.content?.takeIf { it != "null" },
            backdropPath = obj["backdrop_path"]?.jsonPrimitive?.content?.takeIf { it != "null" },
            releaseDate = releaseDate,
            voteAverage = obj["vote_average"]?.jsonPrimitive?.doubleOrNull ?: 0.0,
            overview = obj["overview"]?.jsonPrimitive?.content.orEmpty(),
            isAnime = isAnime
        )

        MediaDetails(
            item = item,
            genres = genres,
            runtimeMinutes = obj["runtime"]?.jsonPrimitive?.intOrNull,
            originCountries = originCountries,
            seasons = seasons,
            cast = cast,
            recommendations = recs
        )
    }

    suspend fun loadEpisodes(tvId: Int, season: Int): List<EpisodeItem> = withContext(Dispatchers.IO) {
        val obj = tmdbGet("tv/$tvId/season/$season") ?: return@withContext emptyList()
        obj["episodes"]?.jsonArray?.mapNotNull { el ->
            val e = runCatching { el.jsonObject }.getOrNull() ?: return@mapNotNull null
            val num = e["episode_number"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null
            EpisodeItem(
                id = e["id"]?.jsonPrimitive?.intOrNull ?: num,
                episodeNumber = num,
                name = e["name"]?.jsonPrimitive?.content ?: "Épisode $num",
                overview = e["overview"]?.jsonPrimitive?.content.orEmpty(),
                airDate = e["air_date"]?.jsonPrimitive?.content?.takeIf { it != "null" },
                stillPath = e["still_path"]?.jsonPrimitive?.content?.takeIf { it != "null" },
                runtime = e["runtime"]?.jsonPrimitive?.intOrNull
            )
        }.orEmpty()
    }

    fun checkHeiwaInfo(type: MediaType, tmdbId: Int): HeiwaCheckResult {
        val base = store.loadSettings().heiwaBaseUrl.trimEnd('/')
        val apiUrl = "$base/api/v1/media/${type.apiValue}/$tmdbId"
        val req = Request.Builder()
            .url(apiUrl)
            .header("Accept", "application/json")
            .header("X-Requested-With", "heiwa-web")
            .header("User-Agent", USER_AGENT)
            .build()

        val summary = runCatching {
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                json.parseToJsonElement(resp.body?.string() ?: return@use null).jsonObject
            }
        }.getOrNull() ?: return HeiwaCheckResult(available = false)

        val available = summary["hasLinks"]?.jsonPrimitive?.booleanOrNull == true
        val hauteQualite = summary["hauteQualite"]?.jsonPrimitive?.booleanOrNull
        if (!available || type != MediaType.MOVIE) {
            return HeiwaCheckResult(available = available, hauteQualite = hauteQualite)
        }

        val linksUrl = "$base/api/v1/media/movie/$tmdbId/links"
        val linksReq = Request.Builder()
            .url(linksUrl)
            .header("Accept", "application/json")
            .header("X-Requested-With", "heiwa-web")
            .header("User-Agent", USER_AGENT)
            .build()

        val linksArr = runCatching {
            http.newCall(linksReq).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                json.parseToJsonElement(resp.body?.string() ?: return@use null)
                    .jsonObject["links"]?.jsonArray
            }
        }.getOrNull()

        if (linksArr.isNullOrEmpty()) {
            return HeiwaCheckResult(
                available = true,
                hauteQualite = hauteQualite,
                qualityStatus = if (hauteQualite == true) "hd" else "unknown"
            )
        }

        val hdSet = linkedSetOf<String>()
        val camSet = linkedSetOf<String>()
        var hasHd = false
        var hasCam = false
        for (el in linksArr) {
            val l = runCatching { el.jsonObject }.getOrNull() ?: continue
            val q = l["quality"]?.jsonPrimitive?.content?.trim().orEmpty()
            val isCam = camQualityRegex.matches(q)
            val langs = l["languages"]?.jsonArray?.mapNotNull {
                it.jsonPrimitive.content.trim().uppercase(Locale.US).takeIf(String::isNotEmpty)
            }.orEmpty().ifEmpty {
                listOfNotNull(
                    l["language"]?.jsonPrimitive?.content?.trim()?.uppercase(Locale.US)?.takeIf(String::isNotEmpty)
                )
            }
            if (isCam) {
                hasCam = true
                camSet.addAll(langs)
            } else {
                hasHd = true
                hdSet.addAll(langs)
            }
        }
        val status = when {
            hasHd && !hasCam -> "hd"
            hasHd && hasCam -> "mixed"
            hasCam && !hasHd -> "cam"
            hauteQualite == true -> "hd"
            else -> "unknown"
        }
        return HeiwaCheckResult(
            available = true,
            hauteQualite = hauteQualite,
            qualityStatus = status,
            hdLanguages = hdSet.toList(),
            camLanguages = camSet.toList()
        )
    }

    private fun checkBlinkFluxAvailable(type: MediaType, tmdbId: Int): Boolean {
        val apiKey = effectiveBlinkFluxKey()
        if (apiKey.isEmpty()) return false
        val base = store.loadSettings().blinkFluxBaseUrl.trimEnd('/')
        val route = if (type == MediaType.MOVIE) "movies/$tmdbId" else "series/$tmdbId/1/1"
        val url = "$base?route=${URLEncoder.encode(route, "UTF-8")}&api_key=${URLEncoder.encode(apiKey, "UTF-8")}"
        val req = Request.Builder().url(url).header("Accept", "application/json").build()
        return runCatching {
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use false
                json.parseToJsonElement(resp.body?.string() ?: return@use false)
                    .jsonObject["success"]?.jsonPrimitive?.booleanOrNull == true
            }
        }.getOrDefault(false)
    }

    private fun checkMoviezAvailable(type: MediaType, tmdbId: Int): Boolean {
        val base = store.loadSettings().moviezBaseUrl.trimEnd('/')
        val path = if (type == MediaType.MOVIE) {
            "/$tmdbId?lang=vf&color=22c55e&hide=speed,settings"
        } else {
            "/serie/$tmdbId/1/1?next=1&lang=vf&color=22c55e&hide=speed,settings"
        }
        val req = Request.Builder()
            .url("$base$path")
            .header("User-Agent", USER_AGENT)
            .header("Referer", "$base/")
            .build()
        return runCatching {
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use false
                resp.body?.string()?.contains("window.P2") == true
            }
        }.getOrDefault(false)
    }

    fun getTodayFranceIso(): String = isoFormat.format(Date())

    fun isEpisodeAiredInFrance(airDate: String?, originCountries: List<String> = emptyList()): Boolean {
        val clean = airDate?.take(10) ?: return false
        if (!clean.matches(Regex("^\\d{4}-\\d{2}-\\d{2}$"))) return false
        val frIso = if (originCountries.any { it.equals("US", true) || it.equals("CA", true) }) {
            addDays(clean, 1)
        } else {
            clean
        }
        return frIso <= getTodayFranceIso()
    }

    private fun addDays(iso: String, days: Int): String {
        val parsed = runCatching { isoFormat.parse(iso.take(10)) }.getOrNull() ?: return iso
        val cal = Calendar.getInstance(parisTz).apply {
            time = parsed
            add(Calendar.DAY_OF_MONTH, days)
        }
        return isoFormat.format(cal.time)
    }

    private fun addMonths(iso: String, months: Int): String {
        val parsed = runCatching { isoFormat.parse(iso.take(10)) }.getOrNull() ?: return iso
        val cal = Calendar.getInstance(parisTz).apply {
            time = parsed
            add(Calendar.MONTH, months)
        }
        return isoFormat.format(cal.time)
    }

    private fun formatCompactFr(iso: String): String {
        val d = runCatching { isoFormat.parse(iso.take(10)) }.getOrNull() ?: return iso
        return compactFrFormat.format(d)
    }

    private fun formatFullFr(iso: String): String {
        val d = runCatching { isoFormat.parse(iso.take(10)) }.getOrNull() ?: return iso
        return fullFrFormat.format(d)
    }

    private fun diffDaysFromToday(iso: String): Int {
        val d = runCatching { isoFormat.parse(iso.take(10)) }.getOrNull() ?: return 0
        val today = runCatching { isoFormat.parse(getTodayFranceIso()) }.getOrNull() ?: return 0
        return ((d.time - today.time) / 86_400_000L).toInt()
    }

    suspend fun resolveMediaStatus(
        item: MediaItem,
        forceRefresh: Boolean = false
    ): MediaStatus = withContext(Dispatchers.IO) {
        val cacheKey = "${item.type}:${item.id}"
        val now = System.currentTimeMillis()
        if (!forceRefresh) {
            statusCache[cacheKey]?.let { (expiresAt, status) ->
                if (now < expiresAt) return@withContext status
            }
        }

        val todayFR = getTodayFranceIso()
        val heiwaDeferred = coroutineScope {
            val h = async { checkHeiwaInfo(item.mediaType, item.id) }
            val bf = async { checkBlinkFluxAvailable(item.mediaType, item.id) }
            val mz = async { checkMoviezAvailable(item.mediaType, item.id) }
            Triple(h.await(), bf.await(), mz.await())
        }
        val (heiwa, hasBf, hasMz) = heiwaDeferred
        val hasAnySource = heiwa.available || hasBf || hasMz

        var upcomingRibbon: String? = null
        var upcomingFullFr: String? = null
        var releaseIsoFr: String? = null
        var isUnavailable = false
        var quality: QualityInfo? = null

        if (item.mediaType == MediaType.MOVIE) {
            val rdObj = tmdbGet("movie/${item.id}/release_dates")
            val results = rdObj?.get("results")?.jsonArray

            fun findEarliest(country: String, types: Set<Int>): String? {
                if (results == null) return null
                val matches = mutableListOf<String>()
                for (el in results) {
                    val row = runCatching { el.jsonObject }.getOrNull() ?: continue
                    if (row["iso_3166_1"]?.jsonPrimitive?.content != country) continue
                    row["release_dates"]?.jsonArray?.forEach { rEl ->
                        val rd = runCatching { rEl.jsonObject }.getOrNull() ?: return@forEach
                        val t = rd["type"]?.jsonPrimitive?.intOrNull ?: return@forEach
                        val d = rd["release_date"]?.jsonPrimitive?.content?.take(10) ?: return@forEach
                        if (t in types && d.matches(Regex("^\\d{4}-\\d{2}-\\d{2}$"))) {
                            matches.add(d)
                        }
                    }
                }
                return matches.minOrNull()
            }

            val usTheatrical = findEarliest("US", setOf(2, 3))
            val usDigital = findEarliest("US", setOf(4, 5))
            val frTheatrical = findEarliest("FR", setOf(2, 3))
            val frDigital = findEarliest("FR", setOf(4, 5))
            val fallback = item.releaseDate.take(10).takeIf { it.matches(Regex("^\\d{4}-\\d{2}-\\d{2}$")) }

            val frEst = frDigital ?: frTheatrical?.let { addMonths(it, 4) } ?: fallback?.let { addMonths(it, 4) }
            val usEst = usDigital ?: usTheatrical?.let { addDays(it, 45) }
            releaseIsoFr = frEst ?: usEst

            if (!hasAnySource && releaseIsoFr != null) {
                if (releaseIsoFr > todayFR) {
                    upcomingRibbon = formatCompactFr(releaseIsoFr)
                    upcomingFullFr = formatFullFr(releaseIsoFr)
                } else {
                    isUnavailable = true
                }
            }

            val earliestTheater = listOfNotNull(frTheatrical, usTheatrical).minOrNull() ?: fallback
            val isInWindow = earliestTheater != null && earliestTheater <= todayFR
            val bounds = listOfNotNull(usEst, frEst).sorted()
            val startIso = bounds.firstOrNull()
            val endIso = bounds.lastOrNull()
            val isRecent = fallback == null || diffDaysFromToday(fallback) >= -240

            quality = when {
                heiwa.available && heiwa.qualityStatus == "hd" && isRecent -> {
                    val langs = heiwa.hdLanguages.joinToString(", ")
                    QualityInfo(
                        phase = QualityPhase.HD,
                        confirmed = true,
                        badgeLabel = "HD disponible",
                        detailLabel = if (langs.isNotEmpty()) "HeiwaStream · $langs" else "Confirmé HD sur HeiwaStream",
                        hdLanguages = heiwa.hdLanguages
                    )
                }
                heiwa.available && heiwa.qualityStatus == "mixed" -> {
                    val parts = buildList {
                        if (heiwa.hdLanguages.isNotEmpty()) add("HD : ${heiwa.hdLanguages.joinToString(", ")}")
                        if (heiwa.camLanguages.isNotEmpty()) add("CAM : ${heiwa.camLanguages.joinToString(", ")}")
                        if (endIso != null && todayFR < endIso) add("HD complète vers le ${formatFullFr(endIso)}")
                    }
                    QualityInfo(
                        phase = QualityPhase.MIXED,
                        confirmed = true,
                        badgeLabel = "HD partielle",
                        detailLabel = parts.joinToString(" · "),
                        hdLanguages = heiwa.hdLanguages,
                        camLanguages = heiwa.camLanguages
                    )
                }
                heiwa.available && heiwa.qualityStatus == "cam" -> {
                    val camLangs = heiwa.camLanguages.joinToString(", ")
                    val rangeLabel = when {
                        startIso != null && endIso != null && todayFR < startIso && startIso != endIso ->
                            "HD estimée entre le ${formatFullFr(startIso)} et le ${formatFullFr(endIso)}"
                        endIso != null && todayFR < endIso ->
                            "Toujours CAM${if (camLangs.isNotEmpty()) " ($camLangs)" else ""} · HD vers le ${formatFullFr(endIso)}"
                        else -> "Confirmé CAM sur HeiwaStream${if (camLangs.isNotEmpty()) " ($camLangs)" else ""}"
                    }
                    QualityInfo(
                        phase = QualityPhase.CAM,
                        confirmed = true,
                        badgeLabel = "Version CAM",
                        detailLabel = rangeLabel,
                        camLanguages = heiwa.camLanguages
                    )
                }
                isInWindow && startIso != null && endIso != null && todayFR < endIso -> {
                    if (todayFR < startIso) {
                        val label = if (startIso == endIso) {
                            "HD estimée vers le ${formatFullFr(startIso)}"
                        } else {
                            "HD estimée entre le ${formatFullFr(startIso)} et le ${formatFullFr(endIso)}"
                        }
                        QualityInfo(
                            phase = QualityPhase.CAM,
                            confirmed = false,
                            badgeLabel = "Version CAM",
                            detailLabel = label
                        )
                    } else {
                        QualityInfo(
                            phase = QualityPhase.TRANSITION,
                            confirmed = false,
                            badgeLabel = "HD possible (VO)",
                            detailLabel = "VF HD attendue vers le ${formatFullFr(endIso)}"
                        )
                    }
                }
                else -> null
            }
        } else {
            val baseDate = item.releaseDate.take(10).takeIf { it.matches(Regex("^\\d{4}-\\d{2}-\\d{2}$")) }
            releaseIsoFr = baseDate
            if (!hasAnySource && baseDate != null) {
                if (baseDate > todayFR) {
                    upcomingRibbon = formatCompactFr(baseDate)
                    upcomingFullFr = formatFullFr(baseDate)
                } else {
                    isUnavailable = true
                }
            }
        }

        val status = MediaStatus(
            isUnavailable = isUnavailable,
            upcomingRibbon = upcomingRibbon,
            upcomingFullFr = upcomingFullFr,
            releaseIsoFr = releaseIsoFr,
            quality = quality
        )
        val ttl = when {
            heiwa.available && heiwa.qualityStatus == "hd" -> 15 * 60_000L
            heiwa.available -> 5 * 60_000L
            else -> 90_000L
        }
        statusCache[cacheKey] = (now + ttl) to status
        status
    }

    fun buildPlayerUrl(
        source: PlayerSource,
        type: MediaType,
        tmdbId: Int,
        season: Int,
        episode: Int
    ): String {
        val settings = store.loadSettings()
        return when (source) {
            PlayerSource.HEIWASTREAM -> {
                val base = settings.heiwaBaseUrl.trimEnd('/')
                if (type == MediaType.MOVIE) {
                    "$base/api/v1/media/movie/$tmdbId/embed"
                } else {
                    "$base/api/v1/media/tv/$tmdbId/season/$season/episode/$episode/embed"
                }
            }
            PlayerSource.BLINKFLUX -> {
                val base = settings.blinkFluxBaseUrl.trimEnd('/')
                val apiKey = effectiveBlinkFluxKey()
                if (type == MediaType.MOVIE) {
                    val route = URLEncoder.encode("movies/$tmdbId/player", "UTF-8")
                    "$base?route=$route&api_key=${URLEncoder.encode(apiKey, "UTF-8")}"
                } else {
                    val route = URLEncoder.encode("series/$tmdbId/player", "UTF-8")
                    "$base?route=$route&api_key=${URLEncoder.encode(apiKey, "UTF-8")}&season=$season&episode=$episode"
                }
            }
            PlayerSource.MOVIEZ -> {
                val base = settings.moviezBaseUrl.trimEnd('/')
                if (type == MediaType.MOVIE) {
                    "$base/$tmdbId?lang=vf&color=22c55e&hide=speed,settings"
                } else {
                    "$base/serie/$tmdbId/$season/$episode?next=1&lang=vf&color=22c55e&hide=speed,settings"
                }
            }
        }
    }

    fun canSendAdditionRequest(): Boolean = getValidatedWebhookUrl() != null

    private fun getValidatedWebhookUrl(): String? {
        val raw = BuildConfig.DISCORD_WEBHOOK_URL.trim()
        if (raw.isEmpty()) return null
        val parsed = raw.toHttpUrlOrNull() ?: return null
        if (parsed.scheme != "https") return null
        if (parsed.host.lowercase(Locale.US) !in allowedWebhookHosts) return null
        if (!parsed.encodedPath.startsWith("/api/webhooks/")) return null
        return parsed.toString()
    }

    suspend fun sendAdditionRequest(
        item: MediaItem,
        season: Int? = null,
        episodes: List<Int> = emptyList(),
        releaseDateFr: String? = null,
        note: String = ""
    ): Result<Unit> = withContext(Dispatchers.IO) {
        val webhook = getValidatedWebhookUrl()
            ?: return@withContext Result.failure(IllegalStateException("Envoi automatique indisponible."))

        val typeLabel = when {
            item.mediaType == MediaType.MOVIE -> "Film"
            item.isAnime -> "Anime"
            else -> "Série"
        }
        val cleanNote = note
            .replace(Regex("@(everyone|here)", RegexOption.IGNORE_CASE), "@\u200B$1")
            .trim()
            .take(300)
        val tmdbUrl = "https://www.themoviedb.org/${item.mediaType.apiValue}/${item.id}"
        val sortedEps = episodes.filter { it >= 1 }.distinct().sorted().take(50)
        val epText = formatRanges(sortedEps)

        val payload = buildJsonObject {
            put("username", "GrinchTV")
            put("allowed_mentions", buildJsonObject {
                put("parse", buildJsonArray {})
            })
            put("embeds", buildJsonArray {
                add(buildJsonObject {
                    put(
                        "title",
                        if (season != null && sortedEps.isNotEmpty()) {
                            "Épisodes manquants : ${item.title} — Saison $season"
                        } else {
                            "Ajoute $typeLabel : ${item.title}"
                        }
                    )
                    put("url", tmdbUrl)
                    put(
                        "description",
                        if (season != null && sortedEps.isNotEmpty()) {
                            "Demande d'ajout des épisodes **$epText** (sortie France passée) dans **GrinchTV**."
                        } else {
                            "Aucune source disponible actuellement (date de sortie France passée). Merci d'ajouter **$typeLabel** dans **GrinchTV**."
                        }
                    )
                    put("color", if (sortedEps.isNotEmpty()) 0xe3b341 else 0x65c429)
                    put("fields", buildJsonArray {
                        add(buildJsonObject {
                            put("name", "Type"); put("value", typeLabel); put("inline", true)
                        })
                        if (item.year.isNotEmpty()) {
                            add(buildJsonObject {
                                put("name", "Année"); put("value", item.year); put("inline", true)
                            })
                        }
                        add(buildJsonObject {
                            put("name", "TMDB ID"); put("value", item.id.toString()); put("inline", true)
                        })
                        if (season != null && sortedEps.isNotEmpty()) {
                            add(buildJsonObject {
                                put("name", "Saison"); put("value", "Saison $season"); put("inline", true)
                            })
                            add(buildJsonObject {
                                put("name", "Épisodes manquants (${sortedEps.size})")
                                put("value", epText)
                                put("inline", true)
                            })
                        }
                        if (!releaseDateFr.isNullOrBlank()) {
                            add(buildJsonObject {
                                put("name", "Sortie France"); put("value", releaseDateFr.take(32)); put("inline", true)
                            })
                        }
                        if (cleanNote.isNotEmpty()) {
                            add(buildJsonObject {
                                put("name", "Précision"); put("value", cleanNote); put("inline", false)
                            })
                        }
                    })
                    item.posterUrl?.let { url ->
                        put("image", buildJsonObject { put("url", url) })
                    }
                    put("footer", buildJsonObject { put("text", "GrinchTV Android/TV") })
                })
            })
        }

        val req = Request.Builder()
            .url(webhook)
            .post(payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
            .build()

        runCatching {
            noRedirectHttp.newCall(req).execute().use { resp ->
                if (resp.isSuccessful) {
                    Result.success(Unit)
                } else {
                    Result.failure(IllegalStateException("Échec de l'envoi (${resp.code})."))
                }
            }
        }.getOrElse {
            Result.failure(IllegalStateException("Impossible d'envoyer la demande."))
        }
    }

    private fun formatRanges(episodes: List<Int>): String {
        if (episodes.isEmpty()) return ""
        val parts = mutableListOf<String>()
        var start = episodes.first()
        var end = start
        for (ep in episodes.drop(1)) {
            if (ep == end + 1) {
                end = ep
            } else {
                parts.add(if (start == end) "E$start" else "E$start–E$end")
                start = ep
                end = ep
            }
        }
        parts.add(if (start == end) "E$start" else "E$start–E$end")
        return parts.joinToString(", ")
    }

    suspend fun checkForApkUpdate(): UpdateInfo? = withContext(Dispatchers.IO) {
        val url = "https://api.github.com/repos/${BuildConfig.GITHUB_OWNER}/${BuildConfig.GITHUB_REPO}/releases/latest"
        val req = Request.Builder()
            .url(url)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "GrinchTV-Android/${BuildConfig.VERSION_NAME}")
            .build()

        runCatching {
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                val obj = json.parseToJsonElement(resp.body?.string() ?: return@use null).jsonObject
                val tag = obj["tag_name"]?.jsonPrimitive?.content?.removePrefix("v")?.trim() ?: return@use null
                if (!isNewerVersion(tag, BuildConfig.VERSION_NAME)) return@use null
                val assets = obj["assets"]?.jsonArray ?: return@use null
                val apkAsset = assets.mapNotNull { runCatching { it.jsonObject }.getOrNull() }
                    .firstOrNull { a ->
                        val name = a["name"]?.jsonPrimitive?.content.orEmpty().lowercase(Locale.US)
                        name == "grinchtv-app.apk"
                    }
                    ?: assets.mapNotNull { runCatching { it.jsonObject }.getOrNull() }
                        .firstOrNull { a ->
                            val name = a["name"]?.jsonPrimitive?.content.orEmpty().lowercase(Locale.US)
                            name.endsWith(".apk") && name.contains("grinch")
                        }
                    ?: assets.mapNotNull { runCatching { it.jsonObject }.getOrNull() }
                        .firstOrNull { a ->
                            a["name"]?.jsonPrimitive?.content.orEmpty().lowercase(Locale.US).endsWith(".apk")
                        }
                    ?: return@use null

                val dlUrl = apkAsset["browser_download_url"]?.jsonPrimitive?.content ?: return@use null
                if (!dlUrl.startsWith("https://")) return@use null
                UpdateInfo(
                    latestVersion = tag,
                    downloadUrl = dlUrl,
                    assetName = apkAsset["name"]?.jsonPrimitive?.content ?: "GrinchTV-App.apk",
                    assetSizeBytes = apkAsset["size"]?.jsonPrimitive?.longOrNull ?: 0L,
                    releaseNotes = obj["body"]?.jsonPrimitive?.content.orEmpty().take(500)
                )
            }
        }.getOrNull()
    }

    suspend fun downloadApk(
        update: UpdateInfo,
        destDir: File,
        onProgress: (Float) -> Unit
    ): File? = withContext(Dispatchers.IO) {
        if (!update.downloadUrl.startsWith("https://")) return@withContext null
        destDir.mkdirs()
        val outFile = File(destDir, "GrinchTV-App.apk")
        val req = Request.Builder()
            .url(update.downloadUrl)
            .header("User-Agent", "GrinchTV-Android/${BuildConfig.VERSION_NAME}")
            .build()

        runCatching {
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                val body = resp.body ?: return@use null
                val total = body.contentLength().takeIf { it > 0 } ?: update.assetSizeBytes
                body.byteStream().use { input ->
                    outFile.outputStream().use { output ->
                        val buffer = ByteArray(16 * 1024)
                        var copied = 0L
                        while (true) {
                            val read = input.read(buffer)
                            if (read <= 0) break
                            output.write(buffer, 0, read)
                            copied += read
                            if (total > 0) {
                                onProgress((copied.toFloat() / total.toFloat()).coerceIn(0f, 1f))
                            }
                        }
                    }
                }
                outFile
            }
        }.getOrNull()
    }

    private fun isNewerVersion(remote: String, local: String): Boolean {
        val r = remote.split(".").mapNotNull { it.filter(Char::isDigit).toIntOrNull() }
        val l = local.split(".").mapNotNull { it.filter(Char::isDigit).toIntOrNull() }
        val maxLen = maxOf(r.size, l.size)
        for (i in 0 until maxLen) {
            val rv = r.getOrElse(i) { 0 }
            val lv = l.getOrElse(i) { 0 }
            if (rv != lv) return rv > lv
        }
        return false
    }

    companion object {
        private const val USER_AGENT =
            "Mozilla/5.0 (Linux; Android 12; Fire TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
    }
}

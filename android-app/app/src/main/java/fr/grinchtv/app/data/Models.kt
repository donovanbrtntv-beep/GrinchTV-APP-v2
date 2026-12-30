package fr.grinchtv.app.data

import kotlinx.serialization.Serializable

enum class AppTab(val label: String) {
    HOME("Accueil"),
    MOVIES("Films"),
    SERIES("Séries"),
    ANIMES("Animés"),
    TV("TV en direct"),
    WATCHLIST("Ma liste")
}

enum class PlayerSource(val label: String) {
    HEIWA("HeiwaStream"),
    BLINKFLUX("BlinkFlux MP4"),
    MOVIEZ("Moviez"),
    NYXORA("Nyxora")
}

@Serializable
data class TmdbGenre(
    val id: Int = 0,
    val name: String = ""
)

@Serializable
data class TmdbMedia(
    val id: Int = 0,
    val media_type: String? = null,
    val title: String? = null,
    val name: String? = null,
    val original_title: String? = null,
    val original_name: String? = null,
    val overview: String = "",
    val poster_path: String? = null,
    val backdrop_path: String? = null,
    val release_date: String? = null,
    val first_air_date: String? = null,
    val vote_average: Double = 0.0,
    val vote_count: Int = 0,
    val genre_ids: List<Int> = emptyList(),
    val original_language: String? = null,
    val origin_country: List<String> = emptyList(),
    val popularity: Double = 0.0
) {
    val displayTitle: String
        get() = title?.takeIf { it.isNotBlank() }
            ?: name?.takeIf { it.isNotBlank() }
            ?: original_title?.takeIf { it.isNotBlank() }
            ?: original_name?.takeIf { it.isNotBlank() }
            ?: "Sans titre"

    val releaseYear: String
        get() {
            val d = release_date?.takeIf { it.isNotBlank() } ?: first_air_date.orEmpty()
            return if (d.length >= 4) d.substring(0, 4) else ""
        }

    fun resolvedType(fallback: String = "movie"): String {
        if (media_type == "tv" || media_type == "movie") return media_type
        if (!first_air_date.isNullOrBlank() && release_date.isNullOrBlank()) return "tv"
        if (!name.isNullOrBlank() && title.isNullOrBlank()) return "tv"
        return fallback
    }

    val isLikelyAnime: Boolean
        get() {
            val isTv = media_type == "tv" || !first_air_date.isNullOrBlank() || !name.isNullOrBlank()
            if (!isTv) return false
            if (!genre_ids.contains(16)) return false
            return original_language == "ja" || origin_country.contains("JP")
        }

    fun posterUrl(size: String = "w342"): String? =
        poster_path?.takeIf { it.isNotBlank() }?.let { "https://image.tmdb.org/t/p/$size$it" }

    fun backdropUrl(size: String = "w1280"): String? =
        backdrop_path?.takeIf { it.isNotBlank() }?.let { "https://image.tmdb.org/t/p/$size$it" }
}

@Serializable
data class TmdbCastMember(
    val id: Int = 0,
    val name: String = "",
    val character: String = "",
    val profile_path: String? = null
) {
    fun profileUrl(): String? =
        profile_path?.takeIf { it.isNotBlank() }?.let { "https://image.tmdb.org/t/p/w185$it" }
}

@Serializable
data class TmdbCrewMember(
    val id: Int = 0,
    val name: String = "",
    val job: String = "",
    val department: String? = null,
    val profile_path: String? = null
)

@Serializable
data class TmdbCredits(
    val cast: List<TmdbCastMember> = emptyList(),
    val crew: List<TmdbCrewMember> = emptyList()
)

@Serializable
data class TmdbVideo(
    val id: String = "",
    val key: String = "",
    val name: String = "",
    val site: String = "",
    val type: String = "",
    val official: Boolean = false
)

@Serializable
data class TmdbSeasonSummary(
    val id: Int = 0,
    val season_number: Int = 0,
    val name: String = "",
    val episode_count: Int = 0,
    val air_date: String? = null,
    val poster_path: String? = null,
    val overview: String = ""
)

@Serializable
data class TmdbEpisode(
    val id: Int = 0,
    val episode_number: Int = 0,
    val season_number: Int = 0,
    val name: String = "",
    val overview: String = "",
    val still_path: String? = null,
    val air_date: String? = null,
    val runtime: Int? = null,
    val vote_average: Double = 0.0
) {
    fun stillUrl(): String? =
        still_path?.takeIf { it.isNotBlank() }?.let { "https://image.tmdb.org/t/p/w300$it" }
}

@Serializable
data class TmdbCollectionRef(
    val id: Int = 0,
    val name: String = "",
    val poster_path: String? = null,
    val backdrop_path: String? = null
)

@Serializable
data class TmdbMediaListWrapper(
    val results: List<TmdbMedia> = emptyList()
)

@Serializable
data class TmdbCreator(
    val id: Int = 0,
    val name: String = "",
    val profile_path: String? = null
)

@Serializable
data class TmdbNetwork(
    val id: Int = 0,
    val name: String = ""
)

@Serializable
data class TmdbMediaDetails(
    val id: Int = 0,
    val media_type: String? = null,
    val title: String? = null,
    val name: String? = null,
    val original_title: String? = null,
    val original_name: String? = null,
    val overview: String = "",
    val poster_path: String? = null,
    val backdrop_path: String? = null,
    val release_date: String? = null,
    val first_air_date: String? = null,
    val vote_average: Double = 0.0,
    val vote_count: Int = 0,
    val genres: List<TmdbGenre> = emptyList(),
    val original_language: String? = null,
    val origin_country: List<String> = emptyList(),
    val runtime: Int? = null,
    val episode_run_time: List<Int> = emptyList(),
    val number_of_seasons: Int? = null,
    val number_of_episodes: Int? = null,
    val status: String? = null,
    val tagline: String? = null,
    val belongs_to_collection: TmdbCollectionRef? = null,
    val seasons: List<TmdbSeasonSummary> = emptyList(),
    val credits: TmdbCredits? = null,
    val created_by: List<TmdbCreator> = emptyList(),
    val networks: List<TmdbNetwork> = emptyList(),
    val recommendations: TmdbMediaListWrapper? = null,
    val similar: TmdbMediaListWrapper? = null
) {
    val displayTitle: String
        get() = title?.takeIf { it.isNotBlank() }
            ?: name?.takeIf { it.isNotBlank() }
            ?: original_title?.takeIf { it.isNotBlank() }
            ?: original_name?.takeIf { it.isNotBlank() }
            ?: "Sans titre"

    val releaseYear: String
        get() {
            val d = release_date?.takeIf { it.isNotBlank() } ?: first_air_date.orEmpty()
            return if (d.length >= 4) d.substring(0, 4) else ""
        }

    val isAnime: Boolean
        get() = (media_type == "tv" || !first_air_date.isNullOrBlank()) &&
            genres.any { it.id == 16 } &&
            (original_language == "ja" || origin_country.contains("JP"))

    fun posterUrl(size: String = "w500"): String? =
        poster_path?.takeIf { it.isNotBlank() }?.let { "https://image.tmdb.org/t/p/$size$it" }

    fun backdropUrl(size: String = "w1280"): String? =
        backdrop_path?.takeIf { it.isNotBlank() }?.let { "https://image.tmdb.org/t/p/$size$it" }

    fun toTmdbMedia(type: String): TmdbMedia = TmdbMedia(
        id = id,
        media_type = type,
        title = title,
        name = name,
        original_title = original_title,
        original_name = original_name,
        overview = overview,
        poster_path = poster_path,
        backdrop_path = backdrop_path,
        release_date = release_date,
        first_air_date = first_air_date,
        vote_average = vote_average,
        vote_count = vote_count,
        genre_ids = genres.map { it.id },
        original_language = original_language,
        origin_country = origin_country
    )
}

@Serializable
data class TmdbPersonDetails(
    val id: Int = 0,
    val name: String = "",
    val biography: String = "",
    val birthday: String? = null,
    val place_of_birth: String? = null,
    val known_for_department: String = "",
    val profile_path: String? = null,
    val credits: List<TmdbMedia> = emptyList()
) {
    fun profileUrl(): String? =
        profile_path?.takeIf { it.isNotBlank() }?.let { "https://image.tmdb.org/t/p/w300$it" }
}

@Serializable
data class TmdbListResponse(
    val page: Int = 1,
    val results: List<TmdbMedia> = emptyList(),
    val total_pages: Int = 1,
    val total_results: Int = 0
)

@Serializable
data class StreamingProvider(
    val id: Int,
    val name: String,
    val colorHex: Long
)

val STREAMING_PROVIDERS = listOf(
    StreamingProvider(8, "Netflix", 0xFFE50914),
    StreamingProvider(119, "Prime Video", 0xFF00A8E1),
    StreamingProvider(337, "Disney+", 0xFF1A66FF),
    StreamingProvider(381, "Canal+", 0xFFF3F5F1),
    StreamingProvider(1899, "Max", 0xFF4D7CFF),
    StreamingProvider(350, "Apple TV+", 0xFFD7DFD6),
    StreamingProvider(531, "Paramount+", 0xFF2B82FF),
    StreamingProvider(283, "Crunchyroll", 0xFFF47521)
)

@Serializable
data class WatchlistItem(
    val id: Int,
    val type: String,
    val title: String,
    val poster_path: String? = null,
    val backdrop_path: String? = null,
    val vote_average: Double = 0.0,
    val release_year: String = "",
    val addedAt: Long = System.currentTimeMillis()
) {
    fun toTmdbMedia(): TmdbMedia = TmdbMedia(
        id = id,
        media_type = type,
        title = title,
        name = title,
        poster_path = poster_path,
        backdrop_path = backdrop_path,
        release_date = release_year,
        vote_average = vote_average
    )
}

@Serializable
data class WatchHistoryItem(
    val id: Int,
    val type: String,
    val title: String,
    val poster_path: String? = null,
    val backdrop_path: String? = null,
    val release_year: String = "",
    val season: Int? = null,
    val episode: Int? = null,
    val progressMinutes: Int? = null,
    val lang: String = "vf",
    val isAnime: Boolean? = null,
    val updatedAt: Long = System.currentTimeMillis()
) {
    fun subtitle(): String {
        val minPart = if ((progressMinutes ?: 0) > 0) " · ${progressMinutes} min" else ""
        val langPart = " · ${lang.uppercase()}"
        return if (type == "tv") {
            "S${season ?: 1} E${episode ?: 1}$minPart$langPart"
        } else {
            "Film$minPart$langPart"
        }
    }

    fun toTmdbMedia(): TmdbMedia = TmdbMedia(
        id = id,
        media_type = type,
        title = title,
        name = title,
        poster_path = poster_path,
        backdrop_path = backdrop_path,
        release_date = release_year
    )
}

data class IptvStreamSource(
    val id: String,
    val url: String,
    val label: String,
    val rawName: String,
    val qualityRank: Int
)

data class IptvChannel(
    val id: String,
    val tvgId: String,
    val name: String,
    val logo: String,
    val group: String,
    val channelNumber: Int?,
    val url: String,
    val streams: List<IptvStreamSource> = emptyList()
) {
    val allStreams: List<IptvStreamSource>
        get() = if (streams.isNotEmpty()) streams else listOf(
            IptvStreamSource("$id-flux-1", url, "Flux 1", name, 2)
        )
}

data class EpgProgramItem(
    val channelId: String,
    val title: String,
    val description: String,
    val category: String,
    val icon: String? = null,
    val start: Long,
    val stop: Long
)

data class EpgNowNext(
    val current: EpgProgramItem?,
    val next: EpgProgramItem?,
    val progress: Float
)

data class EpgGuideData(
    val updatedAt: Long,
    val byChannelId: Map<String, List<EpgProgramItem>>,
    val channelNameToId: Map<String, String>,
    val iconByChannelId: Map<String, String>
)

data class PlaybackTarget(
    val id: Int,
    val type: String,
    val title: String,
    val posterPath: String? = null,
    val backdropPath: String? = null,
    val releaseYear: String = "",
    val season: Int = 1,
    val episode: Int = 1,
    val progressMinutes: Int? = null,
    val durationMinutes: Int? = null,
    val lang: String = "vf",
    val isAnime: Boolean = false
)

@Serializable
data class SessionState(
    val uid: String,
    val username: String,
    val idToken: String = "",
    val refreshToken: String = "",
    val email: String = ""
)

@Serializable
data class StreamConfig(
    val heiwaBaseUrl: String = DEFAULT_HEIWA_BASE_URL,
    val blinkFluxBaseUrl: String = DEFAULT_BLINKFLUX_BASE_URL,
    val blinkFluxApiKey: String = DEFAULT_BLINKFLUX_API_KEY,
    val moviezBaseUrl: String = DEFAULT_MOVIEZ_BASE_URL,
    val nyxoraBaseUrl: String = DEFAULT_NYXORA_BASE_URL
)

const val DEFAULT_HEIWA_BASE_URL = "https://heiwastream.fr"
const val DEFAULT_BLINKFLUX_BASE_URL = "https://blinkflux.lol/api/v1/index.php"
const val DEFAULT_BLINKFLUX_API_KEY = "ff_5ae9661d6220e612a00645cb2889d6da5231504cbb68cc32214030b1a783e8e3"
const val DEFAULT_MOVIEZ_BASE_URL = "https://api.moviez.ac"
const val DEFAULT_NYXORA_BASE_URL = "https://api.nyxora.tv"

enum class StreamHealthStatus { OK, UNKNOWN, DEMOTED }
enum class StreamFailureKind { HTTP_HARD, HTTP_BLOCKED, TIMEOUT, FATAL }

@Serializable
data class StreamHealthEntry(
    val status: String = "unknown",
    val demotedUntil: Long = 0L,
    val failureStrikes: Int = 0,
    val timeoutStrikes: Int = 0,
    val lastOkAt: Long = 0L,
    val updatedAt: Long = 0L
)

data class MediaDetailTarget(val type: String, val id: Int)

data class RequestModalTarget(
    val type: String,
    val id: Int,
    val title: String,
    val year: String = "",
    val posterPath: String? = null,
    val seasonNumber: Int? = null,
    val episodes: List<Int> = emptyList(),
    val releaseDateFr: String = ""
)

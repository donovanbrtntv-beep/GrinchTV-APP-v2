package fr.grinchtv.app.data

import kotlinx.serialization.Serializable

enum class MediaType(val apiValue: String, val labelFr: String) {
    MOVIE("movie", "Film"),
    TV("tv", "Série")
}

enum class PlayerSource(val id: String, val label: String) {
    HEIWASTREAM("heiwa", "HeiwaStream"),
    BLINKFLUX("blinkflux", "BlinkFlux MP4"),
    MOVIEZ("moviez", "Moviez");

    companion object {
        fun fromId(id: String): PlayerSource =
            entries.firstOrNull { it.id == id } ?: HEIWASTREAM
    }
}

enum class QualityPhase {
    HD,
    MIXED,
    CAM,
    TRANSITION
}

data class QualityInfo(
    val phase: QualityPhase,
    val confirmed: Boolean,
    val badgeLabel: String,
    val detailLabel: String,
    val hdLanguages: List<String> = emptyList(),
    val camLanguages: List<String> = emptyList()
)

data class MediaStatus(
    val isUnavailable: Boolean = false,
    val upcomingRibbon: String? = null,
    val upcomingFullFr: String? = null,
    val releaseIsoFr: String? = null,
    val quality: QualityInfo? = null
)

@Serializable
data class MediaItem(
    val id: Int,
    val type: String = "movie",
    val title: String,
    val posterPath: String? = null,
    val backdropPath: String? = null,
    val releaseDate: String = "",
    val voteAverage: Double = 0.0,
    val overview: String = "",
    val isAnime: Boolean = false
) {
    val mediaType: MediaType
        get() = if (type == "tv") MediaType.TV else MediaType.MOVIE

    val year: String
        get() = releaseDate.take(4).takeIf { it.length == 4 && it.all(Char::isDigit) }.orEmpty()

    val posterUrl: String?
        get() = posterPath?.takeIf { it.startsWith("/") }?.let { "https://image.tmdb.org/t/p/w500$it" }

    val backdropUrl: String?
        get() = backdropPath?.takeIf { it.startsWith("/") }?.let { "https://image.tmdb.org/t/p/w1280$it" }
}

data class SeasonSummary(
    val seasonNumber: Int,
    val name: String,
    val episodeCount: Int
)

data class EpisodeItem(
    val id: Int,
    val episodeNumber: Int,
    val name: String,
    val overview: String,
    val airDate: String?,
    val stillPath: String?,
    val runtime: Int?
) {
    val stillUrl: String?
        get() = stillPath?.takeIf { it.startsWith("/") }?.let { "https://image.tmdb.org/t/p/w500$it" }
}

data class CastMember(
    val id: Int,
    val name: String,
    val character: String,
    val profilePath: String?
)

data class MediaDetails(
    val item: MediaItem,
    val genres: List<String>,
    val runtimeMinutes: Int?,
    val originCountries: List<String>,
    val seasons: List<SeasonSummary>,
    val cast: List<CastMember>,
    val recommendations: List<MediaItem>
)

@Serializable
data class HistoryItem(
    val id: Int,
    val type: String,
    val title: String,
    val posterPath: String? = null,
    val backdropPath: String? = null,
    val releaseYear: String = "",
    val season: Int = 1,
    val episode: Int = 1,
    val updatedAt: Long = System.currentTimeMillis()
) {
    fun toMediaItem(): MediaItem = MediaItem(
        id = id,
        type = type,
        title = title,
        posterPath = posterPath,
        backdropPath = backdropPath,
        releaseDate = releaseYear
    )
}

@Serializable
data class WatchlistItem(
    val id: Int,
    val type: String,
    val title: String,
    val posterPath: String? = null,
    val backdropPath: String? = null,
    val releaseYear: String = "",
    val voteAverage: Double = 0.0,
    val addedAt: Long = System.currentTimeMillis()
) {
    fun toMediaItem(): MediaItem = MediaItem(
        id = id,
        type = type,
        title = title,
        posterPath = posterPath,
        backdropPath = backdropPath,
        releaseDate = releaseYear,
        voteAverage = voteAverage
    )
}

@Serializable
data class AppSettings(
    val preferredSourceId: String = PlayerSource.HEIWASTREAM.id,
    val heiwaBaseUrl: String = "https://heiwastream.fr",
    val blinkFluxBaseUrl: String = "https://blinkflux.lol/api/v1/index.php",
    val blinkFluxApiKey: String = "",
    val moviezBaseUrl: String = "https://api.moviez.ac",
    val customTmdbKey: String = ""
)

data class UpdateInfo(
    val latestVersion: String,
    val downloadUrl: String,
    val assetName: String,
    val assetSizeBytes: Long,
    val releaseNotes: String
)

data class HomeFeed(
    val trendingMovies: List<MediaItem> = emptyList(),
    val popularSeries: List<MediaItem> = emptyList(),
    val anime: List<MediaItem> = emptyList(),
    val frenchCinema: List<MediaItem> = emptyList(),
    val topRated: List<MediaItem> = emptyList()
)

data class HeiwaCheckResult(
    val available: Boolean,
    val hauteQualite: Boolean? = null,
    val qualityStatus: String = "unknown",
    val hdLanguages: List<String> = emptyList(),
    val camLanguages: List<String> = emptyList()
)

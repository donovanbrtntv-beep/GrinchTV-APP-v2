package fr.grinchtv.app.ui

import android.app.Application
import android.content.Intent
import androidx.core.content.FileProvider
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import fr.grinchtv.app.data.AppSettings
import fr.grinchtv.app.data.EpisodeItem
import fr.grinchtv.app.data.GrinchRepository
import fr.grinchtv.app.data.HistoryItem
import fr.grinchtv.app.data.HomeFeed
import fr.grinchtv.app.data.LocalStore
import fr.grinchtv.app.data.MediaDetails
import fr.grinchtv.app.data.MediaItem
import fr.grinchtv.app.data.MediaStatus
import fr.grinchtv.app.data.MediaType
import fr.grinchtv.app.data.PlayerSource
import fr.grinchtv.app.data.UpdateInfo
import fr.grinchtv.app.data.WatchlistItem
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.File

enum class NavTab(val label: String) {
    HOME("Accueil"),
    SEARCH("Recherche"),
    WATCHLIST("Ma liste"),
    SETTINGS("Paramètres")
}

data class RequestTarget(
    val item: MediaItem,
    val releaseDateFr: String?,
    val season: Int? = null,
    val airedEpisodes: List<EpisodeItem> = emptyList(),
    val upcomingCount: Int = 0
)

data class MainUiState(
    val tab: NavTab = NavTab.HOME,
    val hasTmdbKey: Boolean = true,
    val loadingHome: Boolean = false,
    val homeFeed: HomeFeed = HomeFeed(),
    val searchQuery: String = "",
    val searching: Boolean = false,
    val searchResults: List<MediaItem> = emptyList(),
    val history: List<HistoryItem> = emptyList(),
    val watchlist: List<WatchlistItem> = emptyList(),
    val statuses: Map<String, MediaStatus> = emptyMap(),
    val selectedDetails: MediaDetails? = null,
    val loadingDetails: Boolean = false,
    val selectedSeason: Int = 1,
    val episodes: List<EpisodeItem> = emptyList(),
    val loadingEpisodes: Boolean = false,
    val watchedKeys: Set<String> = emptySet(),
    val requestTarget: RequestTarget? = null,
    val requestSending: Boolean = false,
    val requestFeedback: String? = null,
    val settings: AppSettings = AppSettings(),
    val updateInfo: UpdateInfo? = null,
    val checkingUpdate: Boolean = false,
    val updateMessage: String? = null,
    val downloadingUpdate: Boolean = false,
    val downloadProgress: Float = 0f
)

class GrinchViewModel(application: Application) : AndroidViewModel(application) {
    val store = LocalStore(application)
    val repo = GrinchRepository(store)

    private val _state = MutableStateFlow(
        MainUiState(
            hasTmdbKey = repo.hasTmdbKey(),
            history = store.loadHistory(),
            watchlist = store.loadWatchlist(),
            settings = store.loadSettings()
        )
    )
    val state: StateFlow<MainUiState> = _state.asStateFlow()

    private val pendingStatusKeys = mutableSetOf<String>()
    private var searchJob: Job? = null

    init {
        if (repo.hasTmdbKey()) {
            refreshHome()
        }
        checkUpdates(silent = true)
    }

    fun selectTab(tab: NavTab) {
        _state.update { it.copy(tab = tab) }
    }

    fun refreshHome() {
        viewModelScope.launch {
            _state.update { it.copy(loadingHome = true, hasTmdbKey = repo.hasTmdbKey()) }
            val feed = repo.loadHomeFeed()
            _state.update { it.copy(loadingHome = false, homeFeed = feed) }
        }
    }

    fun onSearchQueryChange(query: String) {
        _state.update { it.copy(searchQuery = query) }
        searchJob?.cancel()
        if (query.trim().length < 2) {
            _state.update { it.copy(searching = false, searchResults = emptyList()) }
            return
        }
        searchJob = viewModelScope.launch {
            delay(320)
            _state.update { it.copy(searching = true) }
            val results = repo.search(query)
            _state.update { it.copy(searching = false, searchResults = results) }
        }
    }

    fun ensureStatus(item: MediaItem, forceRefresh: Boolean = false) {
        val key = "${item.type}:${item.id}"
        if (!forceRefresh && _state.value.statuses.containsKey(key)) return
        if (!forceRefresh && !pendingStatusKeys.add(key)) return
        viewModelScope.launch {
            val status = repo.resolveMediaStatus(item, forceRefresh = forceRefresh)
            pendingStatusKeys.remove(key)
            _state.update { st -> st.copy(statuses = st.statuses + (key to status)) }
        }
    }

    fun openItem(item: MediaItem, bypassUnavailablePrompt: Boolean = false) {
        val key = "${item.type}:${item.id}"
        val status = _state.value.statuses[key]
        if (!bypassUnavailablePrompt && status?.isUnavailable == true) {
            _state.update {
                it.copy(
                    requestTarget = RequestTarget(
                        item = item,
                        releaseDateFr = status.releaseIsoFr
                    ),
                    requestFeedback = null
                )
            }
            return
        }
        viewModelScope.launch {
            _state.update {
                it.copy(
                    loadingDetails = true,
                    selectedDetails = null,
                    episodes = emptyList(),
                    requestTarget = null
                )
            }
            val details = repo.loadDetails(item.mediaType, item.id)
            if (details == null) {
                _state.update { it.copy(loadingDetails = false) }
                return@launch
            }
            val firstSeason = details.seasons.firstOrNull()?.seasonNumber ?: 1
            val watched = if (details.item.mediaType == MediaType.TV) {
                store.loadWatchedEpisodes(details.item.id)
            } else emptySet()
            _state.update {
                it.copy(
                    loadingDetails = false,
                    selectedDetails = details,
                    selectedSeason = firstSeason,
                    watchedKeys = watched
                )
            }
            // Vérifie toujours HeiwaStream en direct sur la fiche (avant/entre/après les dates US et FR)
            ensureStatus(details.item, forceRefresh = true)
            if (details.item.mediaType == MediaType.TV && details.seasons.isNotEmpty()) {
                loadSeason(details.item.id, firstSeason)
            }
        }
    }

    fun closeDetails() {
        _state.update { it.copy(selectedDetails = null, episodes = emptyList()) }
    }

    fun loadSeason(tvId: Int, season: Int) {
        viewModelScope.launch {
            _state.update { it.copy(selectedSeason = season, loadingEpisodes = true) }
            val eps = repo.loadEpisodes(tvId, season)
            _state.update { it.copy(episodes = eps, loadingEpisodes = false) }
        }
    }

    fun toggleWatchedEpisode(tvId: Int, season: Int, episode: Int) {
        val updated = store.toggleWatchedEpisode(tvId, season, episode)
        _state.update { it.copy(watchedKeys = updated) }
    }

    fun toggleWatchlist(item: MediaItem) {
        val updated = store.toggleWatchlist(
            WatchlistItem(
                id = item.id,
                type = item.type,
                title = item.title,
                posterPath = item.posterPath,
                backdropPath = item.backdropPath,
                releaseYear = item.year,
                voteAverage = item.voteAverage
            )
        )
        _state.update { it.copy(watchlist = updated) }
    }

    fun recordPlay(item: MediaItem, season: Int, episode: Int) {
        store.saveHistoryItem(
            HistoryItem(
                id = item.id,
                type = item.type,
                title = item.title,
                posterPath = item.posterPath,
                backdropPath = item.backdropPath,
                releaseYear = item.year,
                season = season,
                episode = episode
            )
        )
        _state.update { it.copy(history = store.loadHistory()) }
    }

    fun removeHistory(type: String, id: Int) {
        store.removeHistoryItem(type, id)
        _state.update { it.copy(history = store.loadHistory()) }
    }

    fun openMediaRequest(item: MediaItem, releaseDateFr: String?) {
        _state.update {
            it.copy(
                requestTarget = RequestTarget(
                    item = item,
                    releaseDateFr = releaseDateFr
                ),
                requestFeedback = null
            )
        }
    }

    fun openMissingEpisodesRequest(details: MediaDetails) {
        val aired = _state.value.episodes
            .filter { repo.isEpisodeAiredInFrance(it.airDate, details.originCountries) }
            .sortedBy { it.episodeNumber }
        if (aired.isEmpty()) return
        val upcomingCount = (_state.value.episodes.size - aired.size).coerceAtLeast(0)
        _state.update {
            it.copy(
                requestTarget = RequestTarget(
                    item = details.item,
                    releaseDateFr = aired.lastOrNull()?.airDate,
                    season = _state.value.selectedSeason,
                    airedEpisodes = aired,
                    upcomingCount = upcomingCount
                ),
                requestFeedback = null
            )
        }
    }

    fun closeRequestDialog() {
        _state.update { it.copy(requestTarget = null, requestFeedback = null, requestSending = false) }
    }

    fun submitRequest(target: RequestTarget, selectedEpisodes: List<Int>, note: String) {
        viewModelScope.launch {
            _state.update { it.copy(requestSending = true, requestFeedback = null) }
            val result = repo.sendAdditionRequest(
                item = target.item,
                season = target.season,
                episodes = selectedEpisodes,
                releaseDateFr = target.releaseDateFr,
                note = note
            )
            _state.update {
                it.copy(
                    requestSending = false,
                    requestFeedback = if (result.isSuccess) {
                        "Votre demande a bien été envoyée. Elle sera traitée prochainement."
                    } else {
                        result.exceptionOrNull()?.message ?: "Envoi indisponible pour le moment."
                    }
                )
            }
        }
    }

    fun saveSettings(settings: AppSettings) {
        store.saveSettings(settings)
        _state.update { it.copy(settings = settings, hasTmdbKey = repo.hasTmdbKey()) }
        if (repo.hasTmdbKey() && _state.value.homeFeed.trendingMovies.isEmpty()) {
            refreshHome()
        }
    }

    fun setPreferredSource(source: PlayerSource) {
        saveSettings(_state.value.settings.copy(preferredSourceId = source.id))
    }

    fun checkUpdates(silent: Boolean = false) {
        viewModelScope.launch {
            if (!silent) _state.update { it.copy(checkingUpdate = true, updateMessage = null) }
            val info = repo.checkForApkUpdate()
            _state.update {
                it.copy(
                    checkingUpdate = false,
                    updateInfo = info,
                    updateMessage = when {
                        info != null -> "Nouvelle version v${info.latestVersion} disponible."
                        !silent -> "Vous utilisez déjà la dernière version."
                        else -> null
                    }
                )
            }
        }
    }

    fun downloadAndInstallUpdate() {
        val update = _state.value.updateInfo ?: return
        viewModelScope.launch {
            _state.update { it.copy(downloadingUpdate = true, downloadProgress = 0f, updateMessage = "Téléchargement de l'APK...") }
            val dir = File(getApplication<Application>().cacheDir, "updates")
            val apkFile = repo.downloadApk(update, dir) { progress ->
                _state.update { it.copy(downloadProgress = progress) }
            }
            if (apkFile == null) {
                _state.update { it.copy(downloadingUpdate = false, updateMessage = "Échec du téléchargement de la mise à jour.") }
                return@launch
            }
            _state.update { it.copy(downloadingUpdate = false, updateMessage = "Installation prête...") }
            val ctx = getApplication<Application>()
            val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", apkFile)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            runCatching { ctx.startActivity(intent) }
        }
    }
}

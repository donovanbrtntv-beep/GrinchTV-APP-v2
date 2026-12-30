package fr.grinchtv.app.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import fr.grinchtv.app.UpdateStatus
import fr.grinchtv.app.data.AppTab
import fr.grinchtv.app.data.EpgGuideData
import fr.grinchtv.app.data.EpgNowNext
import fr.grinchtv.app.data.EpgProgramItem
import fr.grinchtv.app.data.FirebaseSync
import fr.grinchtv.app.data.IptvChannel
import fr.grinchtv.app.data.IptvRepository
import fr.grinchtv.app.data.IptvStreamSource
import fr.grinchtv.app.data.LocalStore
import fr.grinchtv.app.data.MediaDetailTarget
import fr.grinchtv.app.data.PlaybackTarget
import fr.grinchtv.app.data.PlayerSource
import fr.grinchtv.app.data.RequestModalTarget
import fr.grinchtv.app.data.SessionState
import fr.grinchtv.app.data.StreamConfig
import fr.grinchtv.app.data.StreamFailureKind
import fr.grinchtv.app.data.StreamHealthStatus
import fr.grinchtv.app.data.TmdbEpisode
import fr.grinchtv.app.data.TmdbGenre
import fr.grinchtv.app.data.TmdbMedia
import fr.grinchtv.app.data.TmdbMediaDetails
import fr.grinchtv.app.data.TmdbPersonDetails
import fr.grinchtv.app.data.TmdbRepository
import fr.grinchtv.app.data.TmdbVideo
import fr.grinchtv.app.data.WatchHistoryItem
import fr.grinchtv.app.data.WatchlistItem
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class HomeData(
    val loading: Boolean = true,
    val error: String? = null,
    val trending: List<TmdbMedia> = emptyList(),
    val popularMovies: List<TmdbMedia> = emptyList(),
    val nowPlayingMovies: List<TmdbMedia> = emptyList(),
    val topRatedMovies: List<TmdbMedia> = emptyList(),
    val popularSeries: List<TmdbMedia> = emptyList(),
    val topRatedSeries: List<TmdbMedia> = emptyList(),
    val popularAnimes: List<TmdbMedia> = emptyList()
)

data class CatalogState(
    val items: List<TmdbMedia> = emptyList(),
    val genres: List<TmdbGenre> = emptyList(),
    val page: Int = 1,
    val totalPages: Int = 1,
    val loading: Boolean = false,
    val loadingMore: Boolean = false,
    val error: String? = null,
    val sortBy: String = "popularity.desc",
    val selectedProviderId: Int? = null,
    val selectedGenreId: Int? = null
)

class MainViewModel(application: Application) : AndroidViewModel(application) {
    private val store = LocalStore(application)
    val tmdb = TmdbRepository()
    val iptv = IptvRepository(application)
    private val firebase = FirebaseSync()

    @Volatile
    var localServerBaseUrl: String = ""
    var onCheckUpdateRequested: (() -> Unit)? = null
    var onDismissReleaseNotesRequested: (() -> Unit)? = null

    private val _activeTab = MutableStateFlow(AppTab.HOME)
    val activeTab: StateFlow<AppTab> = _activeTab.asStateFlow()

    private val _introVisible = MutableStateFlow(true)
    val introVisible: StateFlow<Boolean> = _introVisible.asStateFlow()

    // Overlays & modals (search ALWAYS starts closed!)
    private val _searchOpen = MutableStateFlow(false)
    val searchOpen: StateFlow<Boolean> = _searchOpen.asStateFlow()

    private val _detailTarget = MutableStateFlow<MediaDetailTarget?>(null)
    val detailTarget: StateFlow<MediaDetailTarget?> = _detailTarget.asStateFlow()

    private val _personTargetId = MutableStateFlow<Int?>(null)
    val personTargetId: StateFlow<Int?> = _personTargetId.asStateFlow()

    private val _requestTarget = MutableStateFlow<RequestModalTarget?>(null)
    val requestTarget: StateFlow<RequestModalTarget?> = _requestTarget.asStateFlow()

    private val _playbackTarget = MutableStateFlow<PlaybackTarget?>(null)
    val playbackTarget: StateFlow<PlaybackTarget?> = _playbackTarget.asStateFlow()

    private val _sessionModalOpen = MutableStateFlow(false)
    val sessionModalOpen: StateFlow<Boolean> = _sessionModalOpen.asStateFlow()

    private val _settingsModalOpen = MutableStateFlow(false)
    val settingsModalOpen: StateFlow<Boolean> = _settingsModalOpen.asStateFlow()

    private val _tvPlayerOpen = MutableStateFlow(false)
    val tvPlayerOpen: StateFlow<Boolean> = _tvPlayerOpen.asStateFlow()

    // Home & Catalogs
    private val _homeData = MutableStateFlow(HomeData())
    val homeData: StateFlow<HomeData> = _homeData.asStateFlow()

    private val _moviesCatalog = MutableStateFlow(CatalogState())
    val moviesCatalog: StateFlow<CatalogState> = _moviesCatalog.asStateFlow()

    private val _seriesCatalog = MutableStateFlow(CatalogState())
    val seriesCatalog: StateFlow<CatalogState> = _seriesCatalog.asStateFlow()

    private val _animesCatalog = MutableStateFlow(CatalogState())
    val animesCatalog: StateFlow<CatalogState> = _animesCatalog.asStateFlow()

    // Live TV & EPG
    private val _channels = MutableStateFlow<List<IptvChannel>>(emptyList())
    val channels: StateFlow<List<IptvChannel>> = _channels.asStateFlow()

    private val _channelsLoading = MutableStateFlow(true)
    val channelsLoading: StateFlow<Boolean> = _channelsLoading.asStateFlow()

    private val _activeChannel = MutableStateFlow<IptvChannel?>(null)
    val activeChannel: StateFlow<IptvChannel?> = _activeChannel.asStateFlow()

    private val _epgGuide = MutableStateFlow<EpgGuideData?>(null)
    val epgGuide: StateFlow<EpgGuideData?> = _epgGuide.asStateFlow()

    private val _epgLoading = MutableStateFlow(false)
    val epgLoading: StateFlow<Boolean> = _epgLoading.asStateFlow()

    private val _healthRevision = MutableStateFlow(0)
    val healthRevision: StateFlow<Int> = _healthRevision.asStateFlow()

    // User state (persisted locally + synced via Firebase REST)
    private val _watchlist = MutableStateFlow(store.loadWatchlist())
    val watchlist: StateFlow<List<WatchlistItem>> = _watchlist.asStateFlow()

    private val _history = MutableStateFlow(store.loadHistory())
    val history: StateFlow<List<WatchHistoryItem>> = _history.asStateFlow()

    private val _tvFavorites = MutableStateFlow(store.loadTvFavorites())
    val tvFavorites: StateFlow<List<String>> = _tvFavorites.asStateFlow()

    private val _watchedEpisodes = MutableStateFlow(store.loadWatchedEpisodes())
    val watchedEpisodes: StateFlow<Map<Int, List<String>>> = _watchedEpisodes.asStateFlow()

    private val _episodeProgress = MutableStateFlow(store.loadEpisodeProgress())
    val episodeProgress: StateFlow<Map<Int, Map<String, Int>>> = _episodeProgress.asStateFlow()

    private val _episodeDurations = MutableStateFlow(store.loadEpisodeDurations())
    val episodeDurations: StateFlow<Map<Int, Map<String, Int>>> = _episodeDurations.asStateFlow()

    private val _streamConfig = MutableStateFlow(store.loadStreamConfig())
    val streamConfig: StateFlow<StreamConfig> = _streamConfig.asStateFlow()

    private val _session = MutableStateFlow(store.loadSession())
    val session: StateFlow<SessionState?> = _session.asStateFlow()

    private val _updateStatus = MutableStateFlow<UpdateStatus?>(null)
    val updateStatus: StateFlow<UpdateStatus?> = _updateStatus.asStateFlow()

    private val _toastMessage = MutableStateFlow<String?>(null)
    val toastMessage: StateFlow<String?> = _toastMessage.asStateFlow()

    init {
        viewModelScope.launch {
            delay(1300)
            _introVisible.value = false
        }
        loadHomeData()
        loadChannels()
        loadEpgGuide()
        refreshAndSyncSession()
    }

    fun hideIntro() {
        _introVisible.value = false
    }

    fun showToast(message: String) {
        _toastMessage.value = message
        viewModelScope.launch {
            delay(2800)
            if (_toastMessage.value == message) _toastMessage.value = null
        }
    }

    fun updateAppUpdateStatus(status: UpdateStatus) {
        _updateStatus.value = status
    }

    fun triggerUpdateCheck() {
        onCheckUpdateRequested?.invoke()
    }

    fun dismissReleaseNotes() {
        onDismissReleaseNotesRequested?.invoke()
    }

    // ==================== NAVIGATION ====================

    fun selectTab(tab: AppTab) {
        _activeTab.value = tab
        when (tab) {
            AppTab.MOVIES -> if (_moviesCatalog.value.items.isEmpty() && !_moviesCatalog.value.loading) loadCatalog(AppTab.MOVIES, reset = true)
            AppTab.SERIES -> if (_seriesCatalog.value.items.isEmpty() && !_seriesCatalog.value.loading) loadCatalog(AppTab.SERIES, reset = true)
            AppTab.ANIMES -> if (_animesCatalog.value.items.isEmpty() && !_animesCatalog.value.loading) loadCatalog(AppTab.ANIMES, reset = true)
            AppTab.TV -> {
                if (_channels.value.isEmpty() && !_channelsLoading.value) loadChannels()
                if (_epgGuide.value == null && !_epgLoading.value) loadEpgGuide()
            }
            else -> {}
        }
    }

    fun openSearch() { _searchOpen.value = true }
    fun closeSearch() { _searchOpen.value = false }

    fun openDetail(type: String, id: Int) {
        _searchOpen.value = false
        _detailTarget.value = MediaDetailTarget(type, id)
    }

    fun closeDetail() { _detailTarget.value = null }

    fun openPerson(personId: Int) { _personTargetId.value = personId }
    fun closePerson() { _personTargetId.value = null }

    fun openRequest(target: RequestModalTarget) { _requestTarget.value = target }
    fun closeRequest() { _requestTarget.value = null }

    fun openSessionModal() { _sessionModalOpen.value = true }
    fun closeSessionModal() { _sessionModalOpen.value = false }

    fun openSettingsModal() { _settingsModalOpen.value = true }
    fun closeSettingsModal() { _settingsModalOpen.value = false }

    fun openTvPlayer(channel: IptvChannel? = null) {
        val target = channel ?: _activeChannel.value ?: _channels.value.firstOrNull()
        if (target != null) {
            _activeChannel.value = target
            _tvPlayerOpen.value = true
        } else {
            _activeTab.value = AppTab.TV
        }
    }

    fun closeTvPlayer() { _tvPlayerOpen.value = false }

    fun playMedia(target: PlaybackTarget) {
        _playbackTarget.value = target
        addToHistory(target)
    }

    fun closeCinemaPlayer() { _playbackTarget.value = null }

    /** Handles Android Back button in strict overlay priority order. Returns true if consumed. */
    fun handleBack(): Boolean {
        return when {
            _playbackTarget.value != null -> { _playbackTarget.value = null; true }
            _tvPlayerOpen.value -> { _tvPlayerOpen.value = false; true }
            _requestTarget.value != null -> { _requestTarget.value = null; true }
            _personTargetId.value != null -> { _personTargetId.value = null; true }
            _settingsModalOpen.value -> { _settingsModalOpen.value = false; true }
            _sessionModalOpen.value -> { _sessionModalOpen.value = false; true }
            _detailTarget.value != null -> { _detailTarget.value = null; true }
            _searchOpen.value -> { _searchOpen.value = false; true }
            _activeTab.value != AppTab.HOME -> { _activeTab.value = AppTab.HOME; true }
            else -> false
        }
    }

    // ==================== HOME & CATALOG ====================

    fun loadHomeData() {
        viewModelScope.launch {
            _homeData.update { it.copy(loading = true, error = null) }
            if (!tmdb.isConfigured) {
                _homeData.value = HomeData(
                    loading = false,
                    error = "Clé TMDB manquante dans ce build APK."
                )
                return@launch
            }
            try {
                val trendingDef = async { tmdb.fetchTrending(1) }
                val popMoviesDef = async { tmdb.fetchMoviesCategory("popular", 1).results }
                val nowPlayingDef = async { tmdb.fetchMoviesCategory("now_playing", 1).results }
                val topMoviesDef = async { tmdb.fetchMoviesCategory("top_rated", 1).results }
                val popSeriesDef = async { tmdb.fetchSeriesCategory("popular", 1).results }
                val topSeriesDef = async { tmdb.fetchSeriesCategory("top_rated", 1).results }
                val popAnimesDef = async { tmdb.discoverMedia("tv", 1, animeOnly = true, sortBy = "popularity.desc").results }

                _homeData.value = HomeData(
                    loading = false,
                    trending = trendingDef.await(),
                    popularMovies = popMoviesDef.await(),
                    nowPlayingMovies = nowPlayingDef.await(),
                    topRatedMovies = topMoviesDef.await(),
                    popularSeries = popSeriesDef.await(),
                    topRatedSeries = topSeriesDef.await(),
                    popularAnimes = popAnimesDef.await()
                )
            } catch (e: Exception) {
                _homeData.update { it.copy(loading = false, error = e.message ?: "Erreur réseau TMDB") }
            }
        }
    }

    private fun catalogFlowFor(tab: AppTab): MutableStateFlow<CatalogState> = when (tab) {
        AppTab.MOVIES -> _moviesCatalog
        AppTab.SERIES -> _seriesCatalog
        else -> _animesCatalog
    }

    fun updateCatalogFilter(
        tab: AppTab,
        sortBy: String? = null,
        providerId: Int? = null,
        updateProvider: Boolean = false,
        genreId: Int? = null,
        updateGenre: Boolean = false
    ) {
        val flow = catalogFlowFor(tab)
        flow.update { cur ->
            cur.copy(
                sortBy = sortBy ?: cur.sortBy,
                selectedProviderId = if (updateProvider) providerId else cur.selectedProviderId,
                selectedGenreId = if (updateGenre) genreId else cur.selectedGenreId
            )
        }
        loadCatalog(tab, reset = true)
    }

    fun loadCatalog(tab: AppTab, reset: Boolean) {
        val flow = catalogFlowFor(tab)
        val current = flow.value
        val nextPage = if (reset) 1 else current.page + 1
        if (!reset && (current.loading || current.loadingMore || nextPage > current.totalPages)) return

        val type = if (tab == AppTab.MOVIES) "movie" else "tv"
        val animeOnly = tab == AppTab.ANIMES

        viewModelScope.launch {
            flow.update {
                it.copy(
                    loading = reset,
                    loadingMore = !reset,
                    error = null
                )
            }
            try {
                if (current.genres.isEmpty()) {
                    val g = runCatching { tmdb.fetchGenres(type) }.getOrDefault(emptyList())
                    flow.update { it.copy(genres = g) }
                }
                val res = tmdb.discoverMedia(
                    type = type,
                    page = nextPage,
                    genreId = flow.value.selectedGenreId,
                    providerId = flow.value.selectedProviderId,
                    animeOnly = animeOnly,
                    sortBy = flow.value.sortBy
                )
                flow.update { state ->
                    val merged = if (reset) {
                        res.results
                    } else {
                        val existingIds = state.items.mapTo(HashSet()) { it.id }
                        state.items + res.results.filter { existingIds.add(it.id) }
                    }
                    state.copy(
                        items = merged,
                        page = res.page,
                        totalPages = res.total_pages.coerceAtLeast(1),
                        loading = false,
                        loadingMore = false
                    )
                }
            } catch (e: Exception) {
                flow.update {
                    it.copy(
                        loading = false,
                        loadingMore = false,
                        error = e.message ?: "Impossible de charger le catalogue."
                    )
                }
            }
        }
    }

    // ==================== LIVE TV & EPG ====================

    fun loadChannels() {
        viewModelScope.launch {
            _channelsLoading.value = true
            val list = runCatching { iptv.loadAllChannels() }.getOrDefault(emptyList())
            _channels.value = list
            if (_activeChannel.value == null && list.isNotEmpty()) {
                _activeChannel.value = list.first()
            } else {
                _activeChannel.value?.let { cur ->
                    list.firstOrNull { it.id == cur.id }?.let { _activeChannel.value = it }
                }
            }
            _channelsLoading.value = false
        }
    }

    fun loadEpgGuide() {
        viewModelScope.launch {
            _epgLoading.value = true
            val guide = runCatching { iptv.loadEpgGuide() }.getOrNull()
            if (guide != null) _epgGuide.value = guide
            _epgLoading.value = false
        }
    }

    fun selectChannel(channel: IptvChannel, openFullscreen: Boolean = false) {
        _activeChannel.value = channel
        if (openFullscreen) _tvPlayerOpen.value = true
    }

    fun zapChannel(delta: Int) {
        val list = _channels.value
        if (list.isEmpty()) return
        val curIdx = _activeChannel.value?.let { cur -> list.indexOfFirst { it.id == cur.id } } ?: -1
        val nextIdx = if (curIdx == -1) 0 else ((curIdx + delta) % list.size + list.size) % list.size
        _activeChannel.value = list[nextIdx]
    }

    fun getNowNext(channel: IptvChannel, nowMs: Long = System.currentTimeMillis()): EpgNowNext =
        iptv.getNowNext(channel, _epgGuide.value, nowMs)

    fun getTonightProgram(channel: IptvChannel, targetMs: Long): EpgProgramItem? =
        iptv.getTonightProgram(channel, _epgGuide.value, targetMs)

    fun getChannelLogo(channel: IptvChannel): String =
        channel.logo.ifBlank { iptv.getChannelEpgLogo(channel, _epgGuide.value) }

    fun getSortedStreams(channel: IptvChannel): List<IptvStreamSource> =
        store.sortStreamsByHealth(channel.allStreams)

    fun getStreamHealth(url: String): StreamHealthStatus =
        store.getStreamHealthStatus(url)

    fun recordStreamHealthy(url: String) {
        if (store.recordStreamHealthy(url)) _healthRevision.value++
    }

    fun recordStreamFailure(url: String, kind: StreamFailureKind) {
        if (store.recordStreamFailure(url, kind)) _healthRevision.value++
    }

    fun estimateDelayMs(url: String?): Long = store.estimateDelayMs(url)

    fun toggleTvFavorite(channelId: String) {
        val cur = _tvFavorites.value.toMutableList()
        if (cur.contains(channelId)) {
            cur.remove(channelId)
        } else {
            cur.add(0, channelId)
        }
        val clean = cur.distinct().take(200)
        _tvFavorites.value = clean
        store.saveTvFavorites(clean)
        _session.value?.let { s ->
            viewModelScope.launch { firebase.upsertUserProfile(s, clean) }
        }
    }

    // ==================== WATCHLIST, HISTORY & PROGRESS ====================

    fun isInWatchlist(type: String, id: Int): Boolean =
        _watchlist.value.any { it.type == type && it.id == id }

    fun toggleWatchlist(item: WatchlistItem) {
        val exists = _watchlist.value.any { it.type == item.type && it.id == item.id }
        val next = if (exists) {
            _watchlist.value.filterNot { it.type == item.type && it.id == item.id }
        } else {
            listOf(item.copy(addedAt = System.currentTimeMillis())) +
                _watchlist.value.filterNot { it.type == item.type && it.id == item.id }
        }.take(200)
        _watchlist.value = next
        store.saveWatchlist(next)
        showToast(if (exists) "Retiré de Ma liste" else "Ajouté à Ma liste")
        _session.value?.let { s ->
            viewModelScope.launch {
                if (exists) firebase.deleteWatchlistItem(s, item.type, item.id)
                else firebase.upsertWatchlistItem(s, item)
            }
        }
    }

    fun removeFromHistory(type: String, id: Int) {
        val next = _history.value.filterNot { it.type == type && it.id == id }
        _history.value = next
        store.saveHistory(next)
        _session.value?.let { s ->
            viewModelScope.launch { firebase.deleteHistoryItem(s, type, id) }
        }
    }

    fun clearHistory() {
        val old = _history.value
        _history.value = emptyList()
        store.saveHistory(emptyList())
        _session.value?.let { s ->
            viewModelScope.launch {
                old.forEach { firebase.deleteHistoryItem(s, it.type, it.id) }
            }
        }
    }

    private fun addToHistory(target: PlaybackTarget) {
        val entry = WatchHistoryItem(
            id = target.id,
            type = target.type,
            title = target.title,
            poster_path = target.posterPath,
            backdrop_path = target.backdropPath,
            release_year = target.releaseYear,
            season = if (target.type == "tv") target.season else null,
            episode = if (target.type == "tv") target.episode else null,
            progressMinutes = target.progressMinutes,
            lang = target.lang,
            isAnime = if (target.isAnime) true else null,
            updatedAt = System.currentTimeMillis()
        )
        val next = (listOf(entry) + _history.value.filterNot { it.type == entry.type && it.id == entry.id }).take(30)
        _history.value = next
        store.saveHistory(next)
        _session.value?.let { s ->
            viewModelScope.launch { firebase.upsertHistoryItem(s, entry) }
        }
    }

    fun updatePlaybackProgress(
        target: PlaybackTarget,
        minutesWatched: Int,
        durationMinutes: Int?,
        ended: Boolean
    ) {
        val safeMin = minutesWatched.coerceAtLeast(0)
        val nextHist = _history.value.toMutableList()
        val idx = nextHist.indexOfFirst { it.type == target.type && it.id == target.id }
        val updated = if (idx >= 0) {
            nextHist[idx].copy(
                season = if (target.type == "tv") target.season else null,
                episode = if (target.type == "tv") target.episode else null,
                progressMinutes = safeMin.takeIf { it > 0 } ?: nextHist[idx].progressMinutes,
                updatedAt = System.currentTimeMillis()
            )
        } else {
            WatchHistoryItem(
                id = target.id,
                type = target.type,
                title = target.title,
                poster_path = target.posterPath,
                backdrop_path = target.backdropPath,
                release_year = target.releaseYear,
                season = if (target.type == "tv") target.season else null,
                episode = if (target.type == "tv") target.episode else null,
                progressMinutes = safeMin.takeIf { it > 0 },
                lang = target.lang,
                isAnime = if (target.isAnime) true else null,
                updatedAt = System.currentTimeMillis()
            )
        }
        if (idx >= 0) nextHist.removeAt(idx)
        nextHist.add(0, updated)
        val trimmed = nextHist.take(30)
        _history.value = trimmed
        store.saveHistory(trimmed)

        if (target.type == "tv") {
            val key = LocalStore.makeEpisodeKey(target.season, target.episode)
            val progMap = _episodeProgress.value.toMutableMap()
            val inner = progMap[target.id].orEmpty().toMutableMap()
            inner[key] = safeMin
            progMap[target.id] = inner
            _episodeProgress.value = progMap
            store.saveEpisodeProgress(progMap)

            if (durationMinutes != null && durationMinutes > 0) {
                val durMap = _episodeDurations.value.toMutableMap()
                val innerDur = durMap[target.id].orEmpty().toMutableMap()
                innerDur[key] = durationMinutes
                durMap[target.id] = innerDur
                _episodeDurations.value = durMap
                store.saveEpisodeDurations(durMap)
            }

            if (ended || (durationMinutes != null && durationMinutes > 0 && safeMin.toFloat() / durationMinutes >= 0.88f)) {
                markEpisodeWatched(target.id, target.season, target.episode, true)
            }
        }
        _session.value?.let { s ->
            viewModelScope.launch { firebase.upsertHistoryItem(s, updated) }
        }
    }

    fun isEpisodeWatched(tvId: Int, season: Int, episode: Int): Boolean {
        val key = LocalStore.makeEpisodeKey(season, episode)
        return _watchedEpisodes.value[tvId]?.contains(key) == true
    }

    fun toggleEpisodeWatched(tvId: Int, season: Int, episode: Int) {
        val watched = isEpisodeWatched(tvId, season, episode)
        markEpisodeWatched(tvId, season, episode, !watched)
    }

    fun markEpisodeWatched(tvId: Int, season: Int, episode: Int, watched: Boolean) {
        val key = LocalStore.makeEpisodeKey(season, episode)
        val map = _watchedEpisodes.value.toMutableMap()
        val list = map[tvId].orEmpty().toMutableList()
        if (watched) {
            if (!list.contains(key)) list.add(key)
        } else {
            list.remove(key)
        }
        map[tvId] = list
        _watchedEpisodes.value = map
        store.saveWatchedEpisodes(map)
        _session.value?.let { s ->
            viewModelScope.launch { firebase.saveWatchedEpisodes(s, tvId, list) }
        }
    }

    fun markSeasonWatched(tvId: Int, season: Int, episodeNumbers: List<Int>, watched: Boolean) {
        val map = _watchedEpisodes.value.toMutableMap()
        val set = map[tvId].orEmpty().toMutableSet()
        episodeNumbers.forEach { ep ->
            val key = LocalStore.makeEpisodeKey(season, ep)
            if (watched) set.add(key) else set.remove(key)
        }
        val list = set.toList()
        map[tvId] = list
        _watchedEpisodes.value = map
        store.saveWatchedEpisodes(map)
        _session.value?.let { s ->
            viewModelScope.launch { firebase.saveWatchedEpisodes(s, tvId, list) }
        }
    }

    fun getEpisodeProgressMinutes(tvId: Int, season: Int, episode: Int): Int =
        _episodeProgress.value[tvId]?.get(LocalStore.makeEpisodeKey(season, episode)) ?: 0

    fun getEpisodeDurationMinutes(tvId: Int, season: Int, episode: Int): Int =
        _episodeDurations.value[tvId]?.get(LocalStore.makeEpisodeKey(season, episode)) ?: 0

    // ==================== STREAM CONFIG & SETTINGS ====================

    fun saveStreamConfig(config: StreamConfig) {
        val clean = config.copy(
            heiwaBaseUrl = config.heiwaBaseUrl.trim().trimEnd('/'),
            blinkFluxBaseUrl = config.blinkFluxBaseUrl.trim().trimEnd('/'),
            blinkFluxApiKey = config.blinkFluxApiKey.trim(),
            moviezBaseUrl = config.moviezBaseUrl.trim().trimEnd('/'),
            nyxoraBaseUrl = config.nyxoraBaseUrl.trim().trimEnd('/')
        )
        _streamConfig.value = clean
        store.saveStreamConfig(clean)
        showToast("Paramètres des lecteurs enregistrés")
    }

    // ==================== FIREBASE SESSION SYNC ====================

    private fun refreshAndSyncSession() {
        val existing = _session.value ?: return
        viewModelScope.launch {
            val refreshed = firebase.refreshToken(existing) ?: existing
            _session.value = refreshed
            store.saveSession(refreshed)
            applyCloudSnapshot(refreshed)
        }
    }

    private suspend fun applyCloudSnapshot(session: SessionState) {
        val snap = firebase.fetchSnapshot(session) ?: return
        if (snap.tvFavorites.isNotEmpty()) {
            val merged = (snap.tvFavorites + _tvFavorites.value).distinct().take(200)
            _tvFavorites.value = merged
            store.saveTvFavorites(merged)
        }
        if (snap.watchlist.isNotEmpty()) {
            val map = LinkedHashMap<String, WatchlistItem>()
            snap.watchlist.forEach { map["${it.type}_${it.id}"] = it }
            _watchlist.value.forEach { map.putIfAbsent("${it.type}_${it.id}", it) }
            val merged = map.values.sortedByDescending { it.addedAt }.take(200)
            _watchlist.value = merged
            store.saveWatchlist(merged)
        }
        if (snap.history.isNotEmpty()) {
            val map = LinkedHashMap<String, WatchHistoryItem>()
            snap.history.forEach { map["${it.type}_${it.id}"] = it }
            _history.value.forEach { map.putIfAbsent("${it.type}_${it.id}", it) }
            val merged = map.values.sortedByDescending { it.updatedAt }.take(30)
            _history.value = merged
            store.saveHistory(merged)
        }
        if (snap.watchedEpisodes.isNotEmpty()) {
            val merged = _watchedEpisodes.value.toMutableMap()
            snap.watchedEpisodes.forEach { (tvId, eps) ->
                merged[tvId] = (merged[tvId].orEmpty() + eps).distinct()
            }
            _watchedEpisodes.value = merged
            store.saveWatchedEpisodes(merged)
        }
    }

    suspend fun signInSession(username: String, password: String): Result<Unit> {
        val res = firebase.signIn(username, password)
        return res.map { s ->
            _session.value = s
            store.saveSession(s)
            viewModelScope.launch { applyCloudSnapshot(s) }
            showToast("Connecté : ${s.username}")
        }
    }

    suspend fun signUpSession(username: String, password: String): Result<Unit> {
        val res = firebase.signUp(
            username = username,
            password = password,
            localFavorites = _tvFavorites.value,
            localWatchlist = _watchlist.value,
            localHistory = _history.value
        )
        return res.map { s ->
            _session.value = s
            store.saveSession(s)
            showToast("Compte créé : ${s.username}")
        }
    }

    fun signOutSession() {
        _session.value = null
        store.saveSession(null)
        showToast("Session déconnectée")
    }

    // ==================== PLAYER & DETAIL HELPERS ====================

    suspend fun fetchDetails(type: String, id: Int): Result<TmdbMediaDetails> =
        runCatching { tmdb.fetchMediaDetails(type, id) }

    suspend fun fetchEpisodes(tvId: Int, season: Int): List<TmdbEpisode> =
        runCatching { tmdb.fetchSeasonEpisodes(tvId, season) }.getOrDefault(emptyList())

    suspend fun fetchCollection(id: Int): Pair<String, List<TmdbMedia>>? =
        runCatching { tmdb.fetchCollectionParts(id) }.getOrNull()

    suspend fun fetchTrailer(type: String, id: Int): TmdbVideo? =
        runCatching { tmdb.fetchTrailer(type, id) }.getOrNull()

    suspend fun fetchPerson(id: Int): Result<TmdbPersonDetails> =
        runCatching { tmdb.fetchPersonDetails(id) }

    suspend fun searchTmdb(query: String): List<TmdbMedia> =
        runCatching { tmdb.searchMulti(query, 1) }.getOrDefault(emptyList())

    suspend fun checkPlayerAvailability(source: PlayerSource, target: PlaybackTarget): Boolean =
        tmdb.checkAvailability(source, target, _streamConfig.value)

    suspend fun sendDiscordRequest(target: RequestModalTarget, note: String): Result<Unit> =
        tmdb.sendDiscordRequest(target, note)

    fun buildCinemaSourceUrl(source: PlayerSource, target: PlaybackTarget): String {
        val cfg = _streamConfig.value
        val local = localServerBaseUrl.trimEnd('/')
        val s = target.season.coerceAtLeast(1)
        val e = target.episode.coerceAtLeast(1)
        return when (source) {
            PlayerSource.HEIWA -> {
                val base = cfg.heiwaBaseUrl.trimEnd('/')
                val rawUrl = if (target.type == "movie") {
                    "$base/embed/movie/${target.id}"
                } else {
                    "$base/embed/tv/${target.id}/$s/$e"
                }
                if (target.lang == "vostfr") "$rawUrl?lang=vostfr" else rawUrl
            }
            PlayerSource.BLINKFLUX -> {
                val route = if (target.type == "movie") "movies/${target.id}/player" else "series/${target.id}/player"
                val baseEncoded = java.net.URLEncoder.encode(cfg.blinkFluxBaseUrl, "UTF-8")
                val keyEncoded = java.net.URLEncoder.encode(cfg.blinkFluxApiKey, "UTF-8")
                if (local.isNotEmpty()) {
                    val qs = if (target.type == "movie") {
                        "base=$baseEncoded&route=$route&api_key=$keyEncoded"
                    } else {
                        "base=$baseEncoded&route=$route&api_key=$keyEncoded&season=$s&episode=$e"
                    }
                    "$local/api/blinkflux/player?$qs"
                } else {
                    val qs = if (target.type == "movie") {
                        "route=$route&api_key=$keyEncoded"
                    } else {
                        "route=$route&api_key=$keyEncoded&season=$s&episode=$e"
                    }
                    "${cfg.blinkFluxBaseUrl}?$qs"
                }
            }
            PlayerSource.MOVIEZ -> {
                val baseEncoded = java.net.URLEncoder.encode(cfg.moviezBaseUrl, "UTF-8")
                if (local.isNotEmpty()) {
                    "$local/api/moviez/player?base=$baseEncoded&type=${target.type}&id=${target.id}&season=$s&episode=$e&lang=${target.lang}"
                } else {
                    val base = cfg.moviezBaseUrl.trimEnd('/')
                    if (target.type == "movie") "$base/${target.id}?lang=${target.lang}&color=22c55e"
                    else "$base/serie/${target.id}/$s/$e?next=1&lang=${target.lang}&color=22c55e"
                }
            }
            PlayerSource.NYXORA -> {
                if (local.isNotEmpty()) {
                    "$local/api/nyxora/player?type=${target.type}&id=${target.id}&season=$s&episode=$e"
                } else {
                    val base = cfg.nyxoraBaseUrl.trimEnd('/')
                    if (target.type == "movie") "$base/movie/${target.id}"
                    else "$base/tv/${target.id}/$s/$e"
                }
            }
        }
    }

    fun buildProxiedIptvUrl(rawUrl: String): String {
        val local = localServerBaseUrl.trimEnd('/')
        if (local.isEmpty()) return rawUrl
        val encoded = java.net.URLEncoder.encode(rawUrl, "UTF-8")
        return "$local/api/iptv/stream?url=$encoded"
    }
}

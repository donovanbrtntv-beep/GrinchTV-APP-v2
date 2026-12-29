package fr.grinchtv.app

import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.viewmodel.compose.viewModel
import fr.grinchtv.app.data.MediaItem
import fr.grinchtv.app.data.PlayerSource
import fr.grinchtv.app.ui.GrinchColors
import fr.grinchtv.app.ui.GrinchTheme
import fr.grinchtv.app.ui.GrinchViewModel
import fr.grinchtv.app.ui.HomeScreen
import fr.grinchtv.app.ui.MediaDetailScreen
import fr.grinchtv.app.ui.NavTab
import fr.grinchtv.app.ui.PrivateRequestDialog
import fr.grinchtv.app.ui.SearchScreen
import fr.grinchtv.app.ui.SettingsScreen
import fr.grinchtv.app.ui.TopNavBar
import fr.grinchtv.app.ui.WatchlistScreen

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val uiModeManager = getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
        val isTv = uiModeManager?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION

        setContent {
            GrinchTheme {
                val vm: GrinchViewModel = viewModel()
                val state by vm.state.collectAsState()

                BackHandler(enabled = state.requestTarget != null || state.selectedDetails != null || state.tab != NavTab.HOME) {
                    when {
                        state.requestTarget != null -> vm.closeRequestDialog()
                        state.selectedDetails != null -> vm.closeDetails()
                        state.tab != NavTab.HOME -> vm.selectTab(NavTab.HOME)
                    }
                }

                val launchPlayer: (MediaItem, Int, Int, PlayerSource) -> Unit = { item, s, e, src ->
                    vm.recordPlay(item, s, e)
                    startActivity(
                        Intent(this@MainActivity, PlayerActivity::class.java).apply {
                            putExtra(PlayerActivity.EXTRA_TYPE, item.type)
                            putExtra(PlayerActivity.EXTRA_ID, item.id)
                            putExtra(PlayerActivity.EXTRA_SEASON, s)
                            putExtra(PlayerActivity.EXTRA_EPISODE, e)
                            putExtra(PlayerActivity.EXTRA_TITLE, item.title)
                            putExtra(PlayerActivity.EXTRA_SOURCE, src.id)
                        }
                    )
                }

                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(GrinchColors.Background)
                ) {
                    val details = state.selectedDetails
                    if (details != null) {
                        MediaDetailScreen(
                            details = details,
                            state = state,
                            isTv = isTv,
                            isAiredFr = { air, countries -> vm.repo.isEpisodeAiredInFrance(air, countries) },
                            onBack = vm::closeDetails,
                            onPlay = launchPlayer,
                            onToggleWatchlist = vm::toggleWatchlist,
                            onSelectSeason = vm::loadSeason,
                            onToggleEpisodeWatched = vm::toggleWatchedEpisode,
                            onOpenMissingEpisodes = vm::openMissingEpisodesRequest,
                            onRequestMedia = { item, frDate ->
                                vm.openMediaRequest(item, frDate)
                            },
                            onOpenRelated = { vm.openItem(it) },
                            onEnsureStatus = { vm.ensureStatus(it) }
                        )
                    } else {
                        Column(modifier = Modifier.fillMaxSize()) {
                            TopNavBar(
                                currentTab = state.tab,
                                isTv = isTv,
                                hasUpdate = state.updateInfo != null,
                                onSelectTab = vm::selectTab
                            )
                            Box(modifier = Modifier.weight(1f)) {
                                when (state.tab) {
                                    NavTab.HOME -> HomeScreen(
                                        state = state,
                                        isTv = isTv,
                                        onEnsureStatus = { vm.ensureStatus(it) },
                                        onOpenItem = { vm.openItem(it) },
                                        onRemoveHistory = vm::removeHistory,
                                        onRefresh = vm::refreshHome,
                                        onGoSettings = { vm.selectTab(NavTab.SETTINGS) }
                                    )
                                    NavTab.SEARCH -> SearchScreen(
                                        state = state,
                                        isTv = isTv,
                                        onQueryChange = vm::onSearchQueryChange,
                                        onEnsureStatus = { vm.ensureStatus(it) },
                                        onOpenItem = { vm.openItem(it) }
                                    )
                                    NavTab.WATCHLIST -> WatchlistScreen(
                                        state = state,
                                        isTv = isTv,
                                        onEnsureStatus = { vm.ensureStatus(it) },
                                        onOpenItem = { vm.openItem(it) }
                                    )
                                    NavTab.SETTINGS -> SettingsScreen(
                                        state = state,
                                        isTv = isTv,
                                        onSaveSettings = vm::saveSettings,
                                        onCheckUpdate = { vm.checkUpdates(silent = false) },
                                        onDownloadUpdate = vm::downloadAndInstallUpdate
                                    )
                                }
                            }
                        }
                    }

                    if (state.loadingDetails) {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(GrinchColors.Background.copy(alpha = 0.72f)),
                            contentAlignment = Alignment.Center
                        ) {
                            CircularProgressIndicator(color = GrinchColors.Green)
                        }
                    }

                    state.requestTarget?.let { reqTarget ->
                        PrivateRequestDialog(
                            target = reqTarget,
                            sending = state.requestSending,
                            feedback = state.requestFeedback,
                            onSubmit = { eps, note -> vm.submitRequest(reqTarget, eps, note) },
                            onOpenDetailsAnyway = if (reqTarget.season == null) {
                                { vm.openItem(reqTarget.item, bypassUnavailablePrompt = true) }
                            } else null,
                            onDismiss = vm::closeRequestDialog
                        )
                    }
                }
            }
        }
    }
}

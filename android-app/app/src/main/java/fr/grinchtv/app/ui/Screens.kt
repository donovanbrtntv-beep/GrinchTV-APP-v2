package fr.grinchtv.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkAdded
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Send
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import coil.compose.AsyncImage
import fr.grinchtv.app.BuildConfig
import fr.grinchtv.app.data.AppSettings
import fr.grinchtv.app.data.MediaDetails
import fr.grinchtv.app.data.MediaItem
import fr.grinchtv.app.data.MediaStatus
import fr.grinchtv.app.data.MediaType
import fr.grinchtv.app.data.PlayerSource
import fr.grinchtv.app.data.QualityPhase

@Composable
fun TopNavBar(
    currentTab: NavTab,
    isTv: Boolean,
    hasUpdate: Boolean,
    onSelectTab: (NavTab) -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(GrinchColors.Background)
            .padding(horizontal = if (isTv) 32.dp else 16.dp, vertical = if (isTv) 16.dp else 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(if (isTv) 16.dp else 8.dp)
    ) {
        Text(
            text = "GrinchTV",
            color = GrinchColors.GreenBright,
            fontSize = if (isTv) 22.sp else 18.sp,
            fontWeight = FontWeight.Black,
            modifier = Modifier.padding(end = if (isTv) 16.dp else 4.dp)
        )
        LazyRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            items(NavTab.entries) { tab ->
                val selected = tab == currentTab
                var focused by remember { mutableStateOf(false) }
                val icon = when (tab) {
                    NavTab.HOME -> Icons.Rounded.Home
                    NavTab.SEARCH -> Icons.Rounded.Search
                    NavTab.WATCHLIST -> Icons.Rounded.Bookmark
                    NavTab.SETTINGS -> Icons.Rounded.Settings
                }
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(
                            when {
                                selected -> GrinchColors.GreenSoftBg
                                focused -> GrinchColors.SurfaceAlt
                                else -> Color.Transparent
                            }
                        )
                        .border(
                            width = if (focused) 2.dp else 1.dp,
                            color = when {
                                focused -> GrinchColors.GreenBright
                                selected -> GrinchColors.GreenSoftBorder
                                else -> Color.Transparent
                            },
                            shape = RoundedCornerShape(8.dp)
                        )
                        .onFocusChanged { focused = it.isFocused }
                        .focusable()
                        .clickable { onSelectTab(tab) }
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Icon(
                        imageVector = icon,
                        contentDescription = tab.label,
                        tint = if (selected || focused) GrinchColors.GreenBright else GrinchColors.TextSecondary,
                        modifier = Modifier.size(18.dp)
                    )
                    if (isTv || selected) {
                        Text(
                            text = if (tab == NavTab.SETTINGS && hasUpdate) "${tab.label} •" else tab.label,
                            color = if (selected || focused) GrinchColors.TextPrimary else GrinchColors.TextSecondary,
                            fontSize = 13.sp,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                            maxLines = 1
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun HomeScreen(
    state: MainUiState,
    isTv: Boolean,
    onEnsureStatus: (MediaItem) -> Unit,
    onOpenItem: (MediaItem) -> Unit,
    onRemoveHistory: (String, Int) -> Unit,
    onRefresh: () -> Unit,
    onGoSettings: () -> Unit
) {
    val cardWidth: Dp = if (isTv) 168.dp else 128.dp
    val sidePad: Dp = if (isTv) 32.dp else 16.dp

    if (!state.hasTmdbKey) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(32.dp),
            contentAlignment = Alignment.Center
        ) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    text = "Clé TMDB manquante",
                    color = GrinchColors.TextPrimary,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "Ajoutez votre clé TMDB dans les paramètres (ou en secret GitHub Actions lors du build) pour charger le catalogue.",
                    color = GrinchColors.TextSecondary,
                    fontSize = 13.sp
                )
                Button(
                    onClick = onGoSettings,
                    colors = ButtonDefaults.buttonColors(containerColor = GrinchColors.Green)
                ) {
                    Text("Ouvrir les paramètres", color = Color(0xFF071104), fontWeight = FontWeight.SemiBold)
                }
            }
        }
        return
    }

    if (state.loadingHome && state.homeFeed.trendingMovies.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = GrinchColors.Green)
        }
        return
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(24.dp)
    ) {
        val hero = state.homeFeed.trendingMovies.firstOrNull()
        if (hero != null) {
            item {
                HeroBanner(
                    item = hero,
                    isTv = isTv,
                    status = state.statuses["${hero.type}:${hero.id}"],
                    onOpen = { onOpenItem(hero) }
                )
            }
        }

        if (state.history.isNotEmpty()) {
            item {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = "Reprendre",
                        color = GrinchColors.TextPrimary,
                        fontSize = if (isTv) 19.sp else 16.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(horizontal = sidePad)
                    )
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = sidePad),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        items(state.history, key = { "${it.type}:${it.id}" }) { h ->
                            val mediaItem = h.toMediaItem()
                            Box {
                                MediaPosterCard(
                                    item = mediaItem,
                                    status = state.statuses["${h.type}:${h.id}"],
                                    onRequestStatus = onEnsureStatus,
                                    onClick = { onOpenItem(mediaItem) },
                                    cardWidth = cardWidth
                                )
                                IconButton(
                                    onClick = { onRemoveHistory(h.type, h.id) },
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .padding(4.dp)
                                        .size(26.dp)
                                        .clip(RoundedCornerShape(13.dp))
                                        .background(Color(0xB3000000))
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.Close,
                                        contentDescription = "Retirer",
                                        tint = Color.White,
                                        modifier = Modifier.size(14.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        if (state.homeFeed.trendingMovies.isNotEmpty()) {
            item {
                MediaSectionRow("Films tendances", state.homeFeed.trendingMovies, state.statuses, cardWidth, sidePad, isTv, onEnsureStatus, onOpenItem)
            }
        }
        if (state.homeFeed.popularSeries.isNotEmpty()) {
            item {
                MediaSectionRow("Séries populaires", state.homeFeed.popularSeries, state.statuses, cardWidth, sidePad, isTv, onEnsureStatus, onOpenItem)
            }
        }
        if (state.homeFeed.anime.isNotEmpty()) {
            item {
                MediaSectionRow("Animes", state.homeFeed.anime, state.statuses, cardWidth, sidePad, isTv, onEnsureStatus, onOpenItem)
            }
        }
        if (state.homeFeed.frenchCinema.isNotEmpty()) {
            item {
                MediaSectionRow("Cinéma français", state.homeFeed.frenchCinema, state.statuses, cardWidth, sidePad, isTv, onEnsureStatus, onOpenItem)
            }
        }
        if (state.homeFeed.topRated.isNotEmpty()) {
            item {
                MediaSectionRow("Incontournables", state.homeFeed.topRated, state.statuses, cardWidth, sidePad, isTv, onEnsureStatus, onOpenItem)
            }
        }
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = sidePad),
                contentAlignment = Alignment.CenterStart
            ) {
                OutlinedButton(
                    onClick = onRefresh,
                    border = BorderStroke(1.dp, GrinchColors.Border)
                ) {
                    Icon(Icons.Rounded.Refresh, contentDescription = null, tint = GrinchColors.Green, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Actualiser le catalogue", color = GrinchColors.TextPrimary, fontSize = 12.sp)
                }
            }
        }
    }
}

@Composable
private fun HeroBanner(
    item: MediaItem,
    isTv: Boolean,
    status: MediaStatus?,
    onOpen: () -> Unit
) {
    val bannerHeight = if (isTv) 320.dp else 230.dp
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(bannerHeight)
            .clickable(onClick = onOpen)
    ) {
        if (item.backdropUrl != null) {
            AsyncImage(
                model = item.backdropUrl,
                contentDescription = item.title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
            )
        }
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        listOf(
                            Color.Transparent,
                            Color(0x99050705),
                            GrinchColors.Background
                        )
                    )
                )
        )
        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(horizontal = if (isTv) 32.dp else 16.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                text = item.title,
                color = GrinchColors.TextPrimary,
                fontSize = if (isTv) 32.sp else 22.sp,
                fontWeight = FontWeight.ExtraBold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
            if (item.overview.isNotBlank()) {
                Text(
                    text = item.overview,
                    color = GrinchColors.TextSecondary,
                    fontSize = if (isTv) 14.sp else 12.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.fillMaxWidth(if (isTv) 0.65f else 1f)
                )
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Button(
                    onClick = onOpen,
                    colors = ButtonDefaults.buttonColors(containerColor = GrinchColors.Green)
                ) {
                    Icon(Icons.Rounded.PlayArrow, contentDescription = null, tint = Color(0xFF071104))
                    Spacer(Modifier.width(4.dp))
                    Text("Ouvrir", color = Color(0xFF071104), fontWeight = FontWeight.Bold)
                }
                status?.quality?.let { q ->
                    QualityBadgePill(q.phase, q.badgeLabel, q.detailLabel)
                }
            }
        }
    }
}

@Composable
private fun MediaSectionRow(
    title: String,
    items: List<MediaItem>,
    statuses: Map<String, MediaStatus>,
    cardWidth: Dp,
    sidePad: Dp,
    isTv: Boolean,
    onEnsureStatus: (MediaItem) -> Unit,
    onOpenItem: (MediaItem) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(
            text = title,
            color = GrinchColors.TextPrimary,
            fontSize = if (isTv) 19.sp else 16.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(horizontal = sidePad)
        )
        LazyRow(
            contentPadding = PaddingValues(horizontal = sidePad),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            items(items, key = { "${it.type}:${it.id}" }) { item ->
                MediaPosterCard(
                    item = item,
                    status = statuses["${item.type}:${item.id}"],
                    onRequestStatus = onEnsureStatus,
                    onClick = { onOpenItem(item) },
                    cardWidth = cardWidth
                )
            }
        }
    }
}

@Composable
fun SearchScreen(
    state: MainUiState,
    isTv: Boolean,
    onQueryChange: (String) -> Unit,
    onEnsureStatus: (MediaItem) -> Unit,
    onOpenItem: (MediaItem) -> Unit
) {
    val sidePad = if (isTv) 32.dp else 16.dp
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = sidePad, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        OutlinedTextField(
            value = state.searchQuery,
            onValueChange = onQueryChange,
            placeholder = { Text("Rechercher un film, une série, un anime...", color = GrinchColors.TextMuted) },
            leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null, tint = GrinchColors.Green) },
            trailingIcon = {
                if (state.searchQuery.isNotEmpty()) {
                    IconButton(onClick = { onQueryChange("") }) {
                        Icon(Icons.Rounded.Close, contentDescription = "Effacer", tint = GrinchColors.TextSecondary)
                    }
                }
            },
            singleLine = true,
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = GrinchColors.Green,
                unfocusedBorderColor = GrinchColors.Border,
                focusedTextColor = GrinchColors.TextPrimary,
                unfocusedTextColor = GrinchColors.TextPrimary,
                cursorColor = GrinchColors.Green,
                focusedContainerColor = GrinchColors.Surface,
                unfocusedContainerColor = GrinchColors.Surface
            ),
            modifier = Modifier.fillMaxWidth()
        )

        if (state.searching) {
            Box(modifier = Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = GrinchColors.Green)
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = if (isTv) 160.dp else 118.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                contentPadding = PaddingValues(bottom = 24.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(state.searchResults, key = { "${it.type}:${it.id}" }) { item ->
                    MediaPosterCard(
                        item = item,
                        status = state.statuses["${item.type}:${item.id}"],
                        onRequestStatus = onEnsureStatus,
                        onClick = { onOpenItem(item) },
                        cardWidth = if (isTv) 160.dp else 118.dp
                    )
                }
            }
        }
    }
}

@Composable
fun WatchlistScreen(
    state: MainUiState,
    isTv: Boolean,
    onEnsureStatus: (MediaItem) -> Unit,
    onOpenItem: (MediaItem) -> Unit
) {
    val sidePad = if (isTv) 32.dp else 16.dp
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = sidePad, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text(
            text = "Ma liste (${state.watchlist.size})",
            color = GrinchColors.TextPrimary,
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold
        )
        if (state.watchlist.isEmpty()) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("Votre liste est vide pour le moment.", color = GrinchColors.TextSecondary)
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = if (isTv) 160.dp else 118.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                contentPadding = PaddingValues(bottom = 24.dp)
            ) {
                items(state.watchlist, key = { "${it.type}:${it.id}" }) { w ->
                    val media = w.toMediaItem()
                    MediaPosterCard(
                        item = media,
                        status = state.statuses["${w.type}:${w.id}"],
                        onRequestStatus = onEnsureStatus,
                        onClick = { onOpenItem(media) },
                        cardWidth = if (isTv) 160.dp else 118.dp
                    )
                }
            }
        }
    }
}

@Composable
fun SettingsScreen(
    state: MainUiState,
    isTv: Boolean,
    onSaveSettings: (AppSettings) -> Unit,
    onCheckUpdate: () -> Unit,
    onDownloadUpdate: () -> Unit
) {
    val sidePad = if (isTv) 32.dp else 16.dp
    var heiwaUrl by remember(state.settings.heiwaBaseUrl) { mutableStateOf(state.settings.heiwaBaseUrl) }
    var moviezUrl by remember(state.settings.moviezBaseUrl) { mutableStateOf(state.settings.moviezBaseUrl) }
    var bfUrl by remember(state.settings.blinkFluxBaseUrl) { mutableStateOf(state.settings.blinkFluxBaseUrl) }
    var bfKey by remember(state.settings.blinkFluxApiKey) { mutableStateOf(state.settings.blinkFluxApiKey) }
    var customTmdb by remember(state.settings.customTmdbKey) { mutableStateOf(state.settings.customTmdbKey) }
    var savedBanner by remember { mutableStateOf(false) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = sidePad, vertical = 12.dp),
        contentPadding = PaddingValues(bottom = 36.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        item {
            Text("Paramètres & Mises à jour", color = GrinchColors.TextPrimary, fontSize = 20.sp, fontWeight = FontWeight.Bold)
        }

        // Bloc Mise à jour APK depuis GitHub Releases (même release que le .exe !)
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(GrinchColors.Surface)
                    .border(1.dp, GrinchColors.Border, RoundedCornerShape(12.dp))
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = "GrinchTV Android/TV — v${BuildConfig.VERSION_NAME}",
                    color = GrinchColors.TextPrimary,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold
                )
                state.updateMessage?.let {
                    Text(it, color = GrinchColors.TextSecondary, fontSize = 12.sp)
                }
                if (state.downloadingUpdate) {
                    LinearProgressIndicator(
                        progress = { state.downloadProgress },
                        color = GrinchColors.Green,
                        trackColor = GrinchColors.SurfaceAlt,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(
                        onClick = onCheckUpdate,
                        enabled = !state.checkingUpdate && !state.downloadingUpdate,
                        border = BorderStroke(1.dp, GrinchColors.Border)
                    ) {
                        Text(if (state.checkingUpdate) "Vérification..." else "Vérifier", color = GrinchColors.TextPrimary)
                    }
                    if (state.updateInfo != null && !state.downloadingUpdate) {
                        Button(
                            onClick = onDownloadUpdate,
                            colors = ButtonDefaults.buttonColors(containerColor = GrinchColors.Green)
                        ) {
                            Icon(Icons.Rounded.Download, contentDescription = null, tint = Color(0xFF071104), modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Installer v${state.updateInfo.latestVersion}", color = Color(0xFF071104), fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }

        // Source préférée
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(GrinchColors.Surface)
                    .border(1.dp, GrinchColors.Border, RoundedCornerShape(12.dp))
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text("Source de lecture par défaut", color = GrinchColors.TextPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(PlayerSource.entries) { src ->
                        val active = state.settings.preferredSourceId == src.id
                        OutlinedButton(
                            onClick = { onSaveSettings(state.settings.copy(preferredSourceId = src.id)) },
                            border = BorderStroke(1.dp, if (active) GrinchColors.Green else GrinchColors.Border),
                            colors = ButtonDefaults.outlinedButtonColors(
                                containerColor = if (active) GrinchColors.GreenSoftBg else Color.Transparent
                            )
                        ) {
                            Text(
                                text = src.label,
                                color = if (active) GrinchColors.GreenBright else GrinchColors.TextPrimary
                            )
                        }
                    }
                }
            }
        }

        // URLs & clés optionnelles
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(GrinchColors.Surface)
                    .border(1.dp, GrinchColors.Border, RoundedCornerShape(12.dp))
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text("Sources & API (optionnel)", color = GrinchColors.TextPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                SettingField("URL HeiwaStream", heiwaUrl) { heiwaUrl = it; savedBanner = false }
                SettingField("URL Moviez", moviezUrl) { moviezUrl = it; savedBanner = false }
                SettingField("URL BlinkFlux", bfUrl) { bfUrl = it; savedBanner = false }
                SettingField("Clé API BlinkFlux (si absente du build)", bfKey) { bfKey = it; savedBanner = false }
                SettingField("Clé TMDB (si absente du build)", customTmdb) { customTmdb = it; savedBanner = false }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Button(
                        onClick = {
                            onSaveSettings(
                                state.settings.copy(
                                    heiwaBaseUrl = heiwaUrl.trim().ifEmpty { "https://heiwastream.fr" },
                                    moviezBaseUrl = moviezUrl.trim().ifEmpty { "https://api.moviez.ac" },
                                    blinkFluxBaseUrl = bfUrl.trim().ifEmpty { "https://blinkflux.lol/api/v1/index.php" },
                                    blinkFluxApiKey = bfKey.trim(),
                                    customTmdbKey = customTmdb.trim()
                                )
                            )
                            savedBanner = true
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = GrinchColors.Green)
                    ) {
                        Text("Enregistrer", color = Color(0xFF071104), fontWeight = FontWeight.SemiBold)
                    }
                    if (savedBanner) {
                        Text("Enregistré", color = GrinchColors.GreenBright, fontSize = 12.sp)
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingField(label: String, value: String, onValueChange: (String) -> Unit) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label, color = GrinchColors.TextSecondary, fontSize = 12.sp) },
        singleLine = true,
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = GrinchColors.Green,
            unfocusedBorderColor = GrinchColors.Border,
            focusedTextColor = GrinchColors.TextPrimary,
            unfocusedTextColor = GrinchColors.TextPrimary,
            cursorColor = GrinchColors.Green
        ),
        modifier = Modifier.fillMaxWidth()
    )
}

@Composable
fun MediaDetailScreen(
    details: MediaDetails,
    state: MainUiState,
    isTv: Boolean,
    isAiredFr: (String?, List<String>) -> Boolean,
    onBack: () -> Unit,
    onPlay: (MediaItem, Int, Int, PlayerSource) -> Unit,
    onToggleWatchlist: (MediaItem) -> Unit,
    onSelectSeason: (Int, Int) -> Unit,
    onToggleEpisodeWatched: (Int, Int, Int) -> Unit,
    onOpenMissingEpisodes: (MediaDetails) -> Unit,
    onRequestMedia: (MediaItem, String?) -> Unit,
    onOpenRelated: (MediaItem) -> Unit,
    onEnsureStatus: (MediaItem) -> Unit
) {
    val item = details.item
    val status = state.statuses["${item.type}:${item.id}"]
    val inWatchlist = state.watchlist.any { it.id == item.id && it.type == item.type }
    val preferredSource = PlayerSource.fromId(state.settings.preferredSourceId)
    val sidePad = if (isTv) 32.dp else 16.dp
    val airedCount = state.episodes.count { isAiredFr(it.airDate, details.originCountries) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(GrinchColors.Background),
        contentPadding = PaddingValues(bottom = 40.dp)
    ) {
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(if (isTv) 300.dp else 220.dp)
            ) {
                if (item.backdropUrl != null) {
                    AsyncImage(
                        model = item.backdropUrl,
                        contentDescription = item.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                }
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                listOf(Color(0x66050705), Color(0x99050705), GrinchColors.Background)
                            )
                        )
                )
                IconButton(
                    onClick = onBack,
                    modifier = Modifier
                        .padding(12.dp)
                        .clip(RoundedCornerShape(20.dp))
                        .background(Color(0x99000000))
                ) {
                    Icon(Icons.Rounded.ArrowBack, contentDescription = "Retour", tint = Color.White)
                }
                Column(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(horizontal = sidePad, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            text = listOfNotNull(
                                if (item.isAnime) "Anime" else item.mediaType.labelFr,
                                item.year.takeIf(String::isNotEmpty),
                                details.runtimeMinutes?.let { "$it min" }
                            ).joinToString(" · "),
                            color = GrinchColors.TextSecondary,
                            fontSize = 12.sp
                        )
                        if (item.voteAverage > 0.0) {
                            Icon(Icons.Rounded.Star, contentDescription = null, tint = GrinchColors.Amber, modifier = Modifier.size(13.dp))
                            Text(String.format(java.util.Locale.US, "%.1f", item.voteAverage), color = GrinchColors.TextPrimary, fontSize = 12.sp)
                        }
                    }
                    Text(
                        text = item.title,
                        color = GrinchColors.TextPrimary,
                        fontSize = if (isTv) 30.sp else 22.sp,
                        fontWeight = FontWeight.ExtraBold
                    )
                    if (details.genres.isNotEmpty()) {
                        Text(details.genres.joinToString(" · "), color = GrinchColors.TextSecondary, fontSize = 12.sp)
                    }
                }
            }
        }

        // Badges statut + qualité temps réel
        item {
            Column(
                modifier = Modifier.padding(horizontal = sidePad, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (status?.isUnavailable == true || status?.upcomingFullFr != null) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(if (status.isUnavailable) GrinchColors.Red else Color(0xFF52D11B))
                                .padding(horizontal = 10.dp, vertical = 4.dp)
                        ) {
                            Text(
                                text = if (status.isUnavailable) "Pas de source" else "Sortie France : ${status.upcomingFullFr}",
                                color = if (status.isUnavailable) Color.White else Color(0xFFE10600),
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                        if (status.isUnavailable) {
                            OutlinedButton(
                                onClick = { onRequestMedia(item, status.releaseIsoFr) },
                                border = BorderStroke(1.dp, GrinchColors.Green.copy(alpha = 0.6f))
                            ) {
                                Icon(Icons.Rounded.Send, contentDescription = null, tint = GrinchColors.GreenBright, modifier = Modifier.size(14.dp))
                                Spacer(Modifier.width(6.dp))
                                Text("Demander l'ajout", color = GrinchColors.GreenBright, fontSize = 12.sp)
                            }
                        }
                    }
                }
                status?.quality?.let { q ->
                    QualityBadgePill(q.phase, q.badgeLabel, q.detailLabel)
                }
            }
        }

        // Boutons d'action principaux
        item {
            Row(
                modifier = Modifier
                    .padding(horizontal = sidePad, vertical = 10.dp)
                    .fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Button(
                    onClick = { onPlay(item, state.selectedSeason, state.episodes.firstOrNull()?.episodeNumber ?: 1, preferredSource) },
                    colors = ButtonDefaults.buttonColors(containerColor = GrinchColors.Green)
                ) {
                    Icon(Icons.Rounded.PlayArrow, contentDescription = null, tint = Color(0xFF071104))
                    Spacer(Modifier.width(4.dp))
                    Text("Regarder", color = Color(0xFF071104), fontWeight = FontWeight.Bold)
                }
                OutlinedButton(
                    onClick = { onToggleWatchlist(item) },
                    border = BorderStroke(1.dp, GrinchColors.Border)
                ) {
                    Icon(
                        imageVector = if (inWatchlist) Icons.Rounded.BookmarkAdded else Icons.Rounded.Bookmark,
                        contentDescription = null,
                        tint = if (inWatchlist) GrinchColors.GreenBright else GrinchColors.TextPrimary,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(if (inWatchlist) "Dans ma liste" else "Ma liste", color = GrinchColors.TextPrimary)
                }
            }
        }

        // Synopsis
        if (item.overview.isNotBlank()) {
            item {
                Text(
                    text = item.overview,
                    color = GrinchColors.TextSecondary,
                    fontSize = if (isTv) 15.sp else 13.sp,
                    lineHeight = 20.sp,
                    modifier = Modifier.padding(horizontal = sidePad, vertical = 8.dp)
                )
            }
        }

        // Saisons & épisodes pour séries / animes
        if (item.mediaType == MediaType.TV && details.seasons.isNotEmpty()) {
            item {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = sidePad, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    LazyRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        items(details.seasons, key = { it.seasonNumber }) { s ->
                            val selected = s.seasonNumber == state.selectedSeason
                            OutlinedButton(
                                onClick = { onSelectSeason(item.id, s.seasonNumber) },
                                border = BorderStroke(1.dp, if (selected) GrinchColors.Green else GrinchColors.Border),
                                colors = ButtonDefaults.outlinedButtonColors(
                                    containerColor = if (selected) GrinchColors.GreenSoftBg else Color.Transparent
                                )
                            ) {
                                Text(
                                    text = "Saison ${s.seasonNumber}",
                                    color = if (selected) GrinchColors.GreenBright else GrinchColors.TextPrimary,
                                    fontSize = 12.sp
                                )
                            }
                        }
                    }
                    if (airedCount > 0) {
                        Spacer(Modifier.width(8.dp))
                        OutlinedButton(
                            onClick = { onOpenMissingEpisodes(details) },
                            border = BorderStroke(1.dp, GrinchColors.AmberBorder),
                            colors = ButtonDefaults.outlinedButtonColors(containerColor = GrinchColors.AmberBg)
                        ) {
                            Icon(Icons.Rounded.Send, contentDescription = null, tint = GrinchColors.AmberText, modifier = Modifier.size(13.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Épisodes manquants", color = GrinchColors.AmberText, fontSize = 11.sp)
                        }
                    }
                }
            }

            if (state.loadingEpisodes) {
                item {
                    Box(modifier = Modifier.fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = GrinchColors.Green, modifier = Modifier.size(28.dp))
                    }
                }
            } else {
                items(state.episodes, key = { it.id }) { ep ->
                    val watched = state.watchedKeys.contains("s${state.selectedSeason}e${ep.episodeNumber}")
                    var focused by remember { mutableStateOf(false) }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = sidePad, vertical = 5.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (focused) GrinchColors.SurfaceAlt else GrinchColors.Surface)
                            .border(
                                width = if (focused) 2.dp else 1.dp,
                                color = if (focused) GrinchColors.GreenBright else GrinchColors.Border,
                                shape = RoundedCornerShape(10.dp)
                            )
                            .onFocusChanged { focused = it.isFocused }
                            .focusable()
                            .clickable { onPlay(item, state.selectedSeason, ep.episodeNumber, preferredSource) }
                            .padding(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        if (ep.stillUrl != null) {
                            AsyncImage(
                                model = ep.stillUrl,
                                contentDescription = ep.name,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .width(104.dp)
                                    .aspectRatio(16f / 9f)
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(GrinchColors.SurfaceAlt)
                            )
                        }
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text(
                                text = "E${ep.episodeNumber} · ${ep.name}",
                                color = GrinchColors.TextPrimary,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            if (ep.overview.isNotBlank()) {
                                Text(
                                    text = ep.overview,
                                    color = GrinchColors.TextSecondary,
                                    fontSize = 11.sp,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                        IconButton(onClick = { onToggleEpisodeWatched(item.id, state.selectedSeason, ep.episodeNumber) }) {
                            Icon(
                                imageVector = Icons.Rounded.Check,
                                contentDescription = "Vu",
                                tint = if (watched) GrinchColors.GreenBright else GrinchColors.TextMuted
                            )
                        }
                    }
                }
            }
        }

        if (details.recommendations.isNotEmpty()) {
            item {
                Spacer(Modifier.height(18.dp))
                MediaSectionRow(
                    title = "Recommandations",
                    items = details.recommendations,
                    statuses = state.statuses,
                    cardWidth = if (isTv) 156.dp else 120.dp,
                    sidePad = sidePad,
                    isTv = isTv,
                    onEnsureStatus = onEnsureStatus,
                    onOpenItem = onOpenRelated
                )
            }
        }
    }
}

@Composable
private fun QualityBadgePill(phase: QualityPhase, label: String, detail: String) {
    val isHd = phase == QualityPhase.HD
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(7.dp))
            .background(if (isHd) GrinchColors.GreenSoftBg else GrinchColors.AmberBg)
            .border(1.dp, if (isHd) GrinchColors.GreenSoftBorder else GrinchColors.AmberBorder, RoundedCornerShape(7.dp))
            .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Text(
            text = label.uppercase(),
            color = if (isHd) GrinchColors.GreenBright else GrinchColors.Amber,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold
        )
        Text("·", color = GrinchColors.TextMuted, fontSize = 11.sp)
        Text(
            text = detail,
            color = if (isHd) Color(0xFFD8F3C6) else GrinchColors.AmberText,
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium
        )
    }
}

@Composable
fun PrivateRequestDialog(
    target: RequestTarget,
    sending: Boolean,
    feedback: String?,
    onSubmit: (List<Int>, String) -> Unit,
    onOpenDetailsAnyway: (() -> Unit)?,
    onDismiss: () -> Unit
) {
    val isEpisodes = target.season != null && target.airedEpisodes.isNotEmpty()
    val selectedEps = remember(target) { mutableStateListOf<Int>() }
    var note by remember(target) { mutableStateOf("") }

    Dialog(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(GrinchColors.Surface)
                .border(1.dp, GrinchColors.Border, RoundedCornerShape(14.dp))
                .padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.Top
            ) {
                if (target.item.posterUrl != null) {
                    AsyncImage(
                        model = target.item.posterUrl,
                        contentDescription = target.item.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .width(68.dp)
                            .aspectRatio(2f / 3f)
                            .clip(RoundedCornerShape(8.dp))
                    )
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = target.item.title,
                        color = GrinchColors.TextPrimary,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = if (isEpisodes) {
                            "Sélectionnez les épisodes déjà sortis en France qui manquent (Saison ${target.season})."
                        } else {
                            "Aucune source disponible malgré une sortie France passée. Voulez-vous demander l'ajout dans GrinchTV ?"
                        },
                        color = GrinchColors.TextSecondary,
                        fontSize = 12.sp
                    )
                }
            }

            if (isEpisodes) {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 180.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(GrinchColors.Background)
                        .border(1.dp, GrinchColors.Border, RoundedCornerShape(8.dp))
                ) {
                    items(target.airedEpisodes, key = { it.id }) { ep ->
                        val checked = selectedEps.contains(ep.episodeNumber)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    if (checked) selectedEps.remove(ep.episodeNumber)
                                    else selectedEps.add(ep.episodeNumber)
                                }
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Checkbox(
                                checked = checked,
                                onCheckedChange = {
                                    if (checked) selectedEps.remove(ep.episodeNumber)
                                    else selectedEps.add(ep.episodeNumber)
                                },
                                colors = CheckboxDefaults.colors(checkedColor = GrinchColors.Green)
                            )
                            Text(
                                text = "E${ep.episodeNumber} · ${ep.name}",
                                color = GrinchColors.TextPrimary,
                                fontSize = 12.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
                if (target.upcomingCount > 0) {
                    Text(
                        text = "${target.upcomingCount} épisode(s) à venir en France masqué(s) car leur date n'est pas encore passée.",
                        color = GrinchColors.TextMuted,
                        fontSize = 11.sp
                    )
                }
            }

            OutlinedTextField(
                value = note,
                onValueChange = { if (it.length <= 300) note = it },
                placeholder = { Text("Précision facultative (VF, VOSTFR...)", color = GrinchColors.TextMuted, fontSize = 12.sp) },
                singleLine = true,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = GrinchColors.Green,
                    unfocusedBorderColor = GrinchColors.Border,
                    focusedTextColor = GrinchColors.TextPrimary,
                    unfocusedTextColor = GrinchColors.TextPrimary
                ),
                modifier = Modifier.fillMaxWidth()
            )

            feedback?.let {
                Text(it, color = GrinchColors.GreenBright, fontSize = 12.sp)
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End
            ) {
                if (!isEpisodes && onOpenDetailsAnyway != null) {
                    OutlinedButton(
                        onClick = onOpenDetailsAnyway,
                        border = BorderStroke(1.dp, GrinchColors.Border),
                        modifier = Modifier.padding(end = 8.dp)
                    ) {
                        Text("Voir la fiche", color = GrinchColors.TextPrimary, fontSize = 12.sp)
                    }
                }
                OutlinedButton(
                    onClick = onDismiss,
                    border = BorderStroke(1.dp, GrinchColors.Border),
                    modifier = Modifier.padding(end = 8.dp)
                ) {
                    Text("Fermer", color = GrinchColors.TextSecondary, fontSize = 12.sp)
                }
                Button(
                    onClick = { onSubmit(selectedEps.toList(), note) },
                    enabled = !sending && (!isEpisodes || selectedEps.isNotEmpty()),
                    colors = ButtonDefaults.buttonColors(containerColor = GrinchColors.Green)
                ) {
                    Text(
                        text = if (sending) "Envoi..." else if (isEpisodes) "Envoyer (${selectedEps.size})" else "Demander l'ajout",
                        color = Color(0xFF071104),
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }
    }
}

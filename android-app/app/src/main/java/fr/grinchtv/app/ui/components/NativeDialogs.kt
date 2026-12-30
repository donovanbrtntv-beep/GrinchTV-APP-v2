package fr.grinchtv.app.ui.components

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.Logout
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Send
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material.icons.rounded.Tv
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import fr.grinchtv.app.ReleaseNotes
import fr.grinchtv.app.UpdateStatus
import fr.grinchtv.app.data.IptvChannel
import fr.grinchtv.app.data.PlaybackTarget
import fr.grinchtv.app.data.RequestModalTarget
import fr.grinchtv.app.data.StreamConfig
import fr.grinchtv.app.data.TmdbEpisode
import fr.grinchtv.app.data.TmdbMedia
import fr.grinchtv.app.data.TmdbMediaDetails
import fr.grinchtv.app.data.TmdbPersonDetails
import fr.grinchtv.app.data.WatchlistItem
import fr.grinchtv.app.ui.MainViewModel
import fr.grinchtv.app.ui.theme.GrinchColors
import fr.grinchtv.app.ui.theme.isTvDevice
import fr.grinchtv.app.ui.theme.tvFocusable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

@Composable
fun IntroSplash(onSkip: () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(GrinchColors.Background)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onSkip
            ),
        contentAlignment = Alignment.Center
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            GrinchLogo()
            Text(
                text = "Films · Séries · Animés · TV en direct",
                color = GrinchColors.TextSecondary,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium
            )
            Spacer(Modifier.height(6.dp))
            CircularProgressIndicator(
                color = GrinchColors.AccentBright,
                strokeWidth = 2.5.dp,
                modifier = Modifier.size(26.dp)
            )
        }
    }
}

@Composable
fun UpdateBanner(
    status: UpdateStatus,
    modifier: Modifier = Modifier
) {
    val show = status.state == "downloading" || status.state == "applying"
    if (!show) return
    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(GrinchColors.SurfaceElevated)
            .border(1.dp, GrinchColors.Accent.copy(alpha = 0.6f), RoundedCornerShape(10.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Icon(
            imageVector = Icons.Rounded.Download,
            contentDescription = null,
            tint = GrinchColors.AccentBright,
            modifier = Modifier.size(20.dp)
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = if (status.state == "applying") {
                    "Installation de la mise à jour ${status.latestTag.orEmpty()}..."
                } else {
                    "Téléchargement ${status.latestTag.orEmpty()} (${status.progress}%)"
                },
                color = GrinchColors.TextPrimary,
                fontWeight = FontWeight.SemiBold,
                fontSize = 13.sp
            )
            Spacer(Modifier.height(4.dp))
            LiveEpgProgressBar(
                progress = (status.progress / 100f).coerceIn(0f, 1f),
                height = 5.dp
            )
        }
    }
}

@Composable
fun ReleaseNotesModal(
    notes: ReleaseNotes,
    onDismiss: () -> Unit
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth(0.9f)
                .heightIn(max = 520.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(GrinchColors.Surface)
                .border(1.dp, GrinchColors.BorderLight, RoundedCornerShape(14.dp))
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text(
                        text = "Nouveautés ${notes.tag}",
                        style = MaterialTheme.typography.titleLarge,
                        color = GrinchColors.AccentBright
                    )
                    notes.title?.takeIf { it.isNotBlank() }?.let {
                        Text(text = it, color = GrinchColors.TextSecondary, fontSize = 12.sp)
                    }
                }
                Box(
                    modifier = Modifier
                        .tvFocusable(shape = CircleShape, onClick = onDismiss)
                        .background(GrinchColors.SurfaceElevated, CircleShape)
                        .padding(6.dp)
                ) {
                    Icon(Icons.Rounded.Close, contentDescription = "Fermer", tint = GrinchColors.TextPrimary)
                }
            }

            Column(
                modifier = Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
            ) {
                Text(
                    text = notes.body.ifBlank { "Améliorations de stabilité et de performance." },
                    color = GrinchColors.TextSecondary,
                    fontSize = 13.sp,
                    lineHeight = 20.sp
                )
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .tvFocusable(shape = RoundedCornerShape(10.dp), onClick = onDismiss)
                    .background(GrinchColors.Accent, RoundedCornerShape(10.dp))
                    .padding(vertical = 11.dp),
                contentAlignment = Alignment.Center
            ) {
                Text("Compris", color = GrinchColors.OnAccent, fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
fun NativeInputField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    isPassword: Boolean = false,
    imeAction: ImeAction = ImeAction.Done,
    onImeAction: (() -> Unit)? = null,
    isTv: Boolean = false
) {
    val keyboardController = LocalSoftwareKeyboardController.current
    val focusRequester = remember { FocusRequester() }
    var editingEnabled by remember { mutableStateOf(!isTv) }

    LaunchedEffect(editingEnabled) {
        if (isTv && editingEnabled) {
            runCatching { focusRequester.requestFocus() }
            keyboardController?.show()
        }
    }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .tvFocusable(
                shape = RoundedCornerShape(10.dp),
                focusedScale = 1.01f,
                unfocusedBorderColor = GrinchColors.BorderLight,
                onClick = {
                    editingEnabled = true
                    runCatching { focusRequester.requestFocus() }
                    keyboardController?.show()
                }
            )
            .background(GrinchColors.Background, RoundedCornerShape(10.dp))
            .padding(horizontal = 14.dp, vertical = 12.dp),
        contentAlignment = Alignment.CenterStart
    ) {
        if (isTv && !editingEnabled) {
            Text(
                text = if (value.isEmpty()) placeholder else if (isPassword) "•".repeat(value.length) else value,
                color = if (value.isEmpty()) GrinchColors.TextMuted else GrinchColors.TextPrimary,
                fontSize = 14.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        } else {
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                singleLine = true,
                textStyle = TextStyle(color = GrinchColors.TextPrimary, fontSize = 14.sp),
                cursorBrush = SolidColor(GrinchColors.AccentBright),
                visualTransformation = if (isPassword) PasswordVisualTransformation() else VisualTransformation.None,
                keyboardOptions = KeyboardOptions(
                    keyboardType = if (isPassword) KeyboardType.Password else KeyboardType.Text,
                    imeAction = imeAction
                ),
                keyboardActions = KeyboardActions(
                    onDone = {
                        keyboardController?.hide()
                        onImeAction?.invoke()
                    },
                    onSearch = {
                        keyboardController?.hide()
                        onImeAction?.invoke()
                    },
                    onGo = {
                        keyboardController?.hide()
                        onImeAction?.invoke()
                    },
                    onSend = {
                        keyboardController?.hide()
                        onImeAction?.invoke()
                    }
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .focusRequester(focusRequester),
                decorationBox = { inner ->
                    if (value.isEmpty()) {
                        Text(placeholder, color = GrinchColors.TextMuted, fontSize = 14.sp, maxLines = 1)
                    }
                    inner()
                }
            )
        }
    }
}

@Composable
fun SearchModal(
    viewModel: MainViewModel,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val isTv = remember { isTvDevice(context) }
    val channels by viewModel.channels.collectAsState()
    var query by remember { mutableStateOf("") }
    var mediaResults by remember { mutableStateOf<List<TmdbMedia>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }

    val channelMatches = remember(query, channels) {
        val q = query.trim().lowercase()
        if (q.isEmpty()) emptyList()
        else channels.filter {
            it.name.lowercase().contains(q) ||
                it.group.lowercase().contains(q) ||
                (it.channelNumber?.toString() == q)
        }.take(16)
    }

    LaunchedEffect(query) {
        val clean = query.trim()
        if (clean.length < 2) {
            mediaResults = emptyList()
            loading = false
            return@LaunchedEffect
        }
        loading = true
        delay(320)
        mediaResults = viewModel.searchTmdb(clean)
        loading = false
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(GrinchColors.Background)
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Box(
                    modifier = Modifier
                        .tvFocusable(shape = CircleShape, unfocusedBorderColor = GrinchColors.Border, onClick = onDismiss)
                        .background(GrinchColors.SurfaceElevated, CircleShape)
                        .padding(9.dp)
                ) {
                    Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "Retour", tint = GrinchColors.TextPrimary)
                }

                Box(modifier = Modifier.weight(1f)) {
                    NativeInputField(
                        value = query,
                        onValueChange = { query = it },
                        placeholder = if (isTv) "Appuyez sur OK pour rechercher un film, série, anime ou chaîne…" else "Rechercher un film, série, anime ou chaîne TV…",
                        imeAction = ImeAction.Search,
                        isTv = isTv
                    )
                }

                if (query.isNotEmpty()) {
                    Box(
                        modifier = Modifier
                            .tvFocusable(shape = CircleShape, unfocusedBorderColor = GrinchColors.Border, onClick = { query = "" })
                            .background(GrinchColors.SurfaceElevated, CircleShape)
                            .padding(9.dp)
                    ) {
                        Icon(Icons.Rounded.Close, contentDescription = "Effacer", tint = GrinchColors.TextSecondary)
                    }
                }
            }

            if (query.trim().length < 2) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Rounded.Search, contentDescription = null, tint = GrinchColors.TextMuted, modifier = Modifier.size(44.dp))
                        Text(
                            text = if (isTv) "Sélectionnez la barre ci-dessus et appuyez sur OK pour ouvrir le clavier." else "Tapez au moins 2 caractères pour rechercher.",
                            color = GrinchColors.TextSecondary,
                            fontSize = 14.sp
                        )
                    }
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    verticalArrangement = Arrangement.spacedBy(16.dp)
                ) {
                    if (channelMatches.isNotEmpty()) {
                        item {
                            Text(
                                text = "Chaînes TV en direct (${channelMatches.size})",
                                style = MaterialTheme.typography.titleMedium,
                                color = GrinchColors.AccentBright
                            )
                            Spacer(Modifier.height(8.dp))
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                items(channelMatches, key = { it.id }) { ch ->
                                    SearchChannelCard(
                                        channel = ch,
                                        logoUrl = viewModel.getChannelLogo(ch),
                                        onClick = {
                                            viewModel.closeSearch()
                                            viewModel.selectChannel(ch, openFullscreen = true)
                                        }
                                    )
                                }
                            }
                        }
                    }

                    item {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Text(
                                text = "Films, Séries & Animés (${mediaResults.size})",
                                style = MaterialTheme.typography.titleMedium,
                                color = GrinchColors.TextPrimary
                            )
                            if (loading) {
                                CircularProgressIndicator(
                                    color = GrinchColors.AccentBright,
                                    strokeWidth = 2.dp,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        }
                    }

                    if (!loading && mediaResults.isEmpty() && channelMatches.isEmpty()) {
                        item {
                            Text(
                                text = "Aucun résultat pour « $query ».",
                                color = GrinchColors.TextSecondary,
                                fontSize = 14.sp
                            )
                        }
                    }

                    val chunked = mediaResults.chunked(4)
                    items(chunked.size) { rowIdx ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            chunked[rowIdx].forEach { m ->
                                MediaPosterCard(
                                    media = m,
                                    width = null,
                                    modifier = Modifier.weight(1f),
                                    badgeText = when {
                                        m.isLikelyAnime -> "ANIME"
                                        m.resolvedType() == "tv" -> "SÉRIE"
                                        else -> "FILM"
                                    },
                                    onClick = { viewModel.openDetail(m.resolvedType(), m.id) }
                                )
                            }
                            repeat((4 - chunked[rowIdx].size).coerceAtLeast(0)) {
                                Spacer(Modifier.weight(1f))
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SearchChannelCard(
    channel: IptvChannel,
    logoUrl: String,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .width(210.dp)
            .tvFocusable(
                shape = RoundedCornerShape(10.dp),
                unfocusedBorderColor = GrinchColors.Border,
                onClick = onClick
            )
            .background(GrinchColors.Surface, RoundedCornerShape(10.dp))
            .padding(10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        ChannelLogoBox(name = channel.name, logoUrl = logoUrl, size = 40.dp)
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = "${channel.channelNumber?.let { "$it. " } ?: ""}${channel.name}",
                color = GrinchColors.TextPrimary,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(
                text = channel.group,
                color = GrinchColors.TextMuted,
                fontSize = 10.sp,
                maxLines = 1
            )
        }
        Icon(Icons.Rounded.Tv, contentDescription = null, tint = GrinchColors.AccentBright, modifier = Modifier.size(16.dp))
    }
}

@Composable
fun MediaDetailModal(
    type: String,
    id: Int,
    viewModel: MainViewModel,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val watchlist by viewModel.watchlist.collectAsState()
    val watchedMap by viewModel.watchedEpisodes.collectAsState()
    val progressMap by viewModel.episodeProgress.collectAsState()
    val durationMap by viewModel.episodeDurations.collectAsState()

    var details by remember(type, id) { mutableStateOf<TmdbMediaDetails?>(null) }
    var loading by remember(type, id) { mutableStateOf(true) }
    var error by remember(type, id) { mutableStateOf<String?>(null) }
    var trailerKey by remember(type, id) { mutableStateOf<String?>(null) }
    var collectionName by remember(type, id) { mutableStateOf<String?>(null) }
    var collectionParts by remember(type, id) { mutableStateOf<List<TmdbMedia>>(emptyList()) }

    var selectedSeason by remember(type, id) { mutableIntStateOf(1) }
    var episodes by remember(type, id, selectedSeason) { mutableStateOf<List<TmdbEpisode>>(emptyList()) }
    var episodesLoading by remember(type, id, selectedSeason) { mutableStateOf(false) }

    val inWatchlist = watchlist.any { it.type == type && it.id == id }

    LaunchedEffect(type, id) {
        loading = true
        error = null
        val res = viewModel.fetchDetails(type, id)
        res.onSuccess { d ->
            details = d
            loading = false
            val firstSeason = d.seasons.firstOrNull { it.season_number >= 1 }?.season_number ?: 1
            selectedSeason = firstSeason
            scope.launch {
                trailerKey = viewModel.fetchTrailer(type, id)?.key
            }
            d.belongs_to_collection?.id?.let { colId ->
                scope.launch {
                    viewModel.fetchCollection(colId)?.let { (name, parts) ->
                        collectionName = name
                        collectionParts = parts
                    }
                }
            }
        }.onFailure { err ->
            error = err.message ?: "Impossible de charger la fiche."
            loading = false
        }
    }

    LaunchedEffect(details?.id, selectedSeason) {
        if (type == "tv" && details != null) {
            episodesLoading = true
            episodes = viewModel.fetchEpisodes(id, selectedSeason)
            episodesLoading = false
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(GrinchColors.Background)
        ) {
            when {
                loading -> {
                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = GrinchColors.AccentBright)
                    }
                }
                error != null || details == null -> {
                    Column(
                        modifier = Modifier.fillMaxSize(),
                        verticalArrangement = Arrangement.Center,
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Text(error ?: "Introuvable", color = GrinchColors.TextSecondary)
                        Spacer(Modifier.height(12.dp))
                        Box(
                            modifier = Modifier
                                .tvFocusable(shape = RoundedCornerShape(8.dp), onClick = onDismiss)
                                .background(GrinchColors.Accent, RoundedCornerShape(8.dp))
                                .padding(horizontal = 18.dp, vertical = 10.dp)
                        ) {
                            Text("Retour", color = GrinchColors.OnAccent, fontWeight = FontWeight.Bold)
                        }
                    }
                }
                else -> {
                    val d = details!!
                    val validSeasons = d.seasons.filter { it.season_number >= 1 }
                    val recs = (d.recommendations?.results.orEmpty() + d.similar?.results.orEmpty())
                        .distinctBy { it.id }
                        .filter { it.id != d.id }
                        .take(16)
                    val epWatchedList = watchedMap[id].orEmpty()
                    val epProg = progressMap[id].orEmpty()
                    val epDur = durationMap[id].orEmpty()

                    LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(bottom = 36.dp)
                    ) {
                        // Backdrop hero
                        item {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(340.dp)
                            ) {
                                AsyncImage(
                                    model = d.backdropUrl("w1280") ?: d.posterUrl("w500"),
                                    contentDescription = d.displayTitle,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize()
                                )
                                Box(
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .background(
                                            Brush.verticalGradient(
                                                colors = listOf(
                                                    GrinchColors.Background.copy(alpha = 0.45f),
                                                    GrinchColors.Background.copy(alpha = 0.65f),
                                                    GrinchColors.Background
                                                )
                                            )
                                        )
                                )

                                // Back button
                                Row(
                                    modifier = Modifier
                                        .align(Alignment.TopStart)
                                        .padding(16.dp)
                                        .tvFocusable(
                                            shape = RoundedCornerShape(8.dp),
                                            unfocusedBorderColor = GrinchColors.BorderLight,
                                            onClick = onDismiss
                                        )
                                        .background(GrinchColors.Black.copy(alpha = 0.72f), RoundedCornerShape(8.dp))
                                        .padding(horizontal = 12.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
                                    Text("Retour", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                                }

                                // Title & Metadata at bottom
                                Row(
                                    modifier = Modifier
                                        .align(Alignment.BottomStart)
                                        .fillMaxWidth()
                                        .padding(horizontal = 20.dp, vertical = 14.dp),
                                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                                    verticalAlignment = Alignment.Bottom
                                ) {
                                    AsyncImage(
                                        model = d.posterUrl("w342"),
                                        contentDescription = d.displayTitle,
                                        contentScale = ContentScale.Crop,
                                        modifier = Modifier
                                            .width(105.dp)
                                            .aspectRatio(2f / 3f)
                                            .clip(RoundedCornerShape(10.dp))
                                            .border(1.dp, GrinchColors.BorderLight, RoundedCornerShape(10.dp))
                                    )
                                    Column(
                                        modifier = Modifier.weight(1f),
                                        verticalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Text(
                                            text = d.displayTitle,
                                            style = MaterialTheme.typography.headlineMedium,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                                        ) {
                                            if (d.releaseYear.isNotEmpty()) {
                                                Text(d.releaseYear, color = GrinchColors.TextSecondary, fontSize = 13.sp)
                                            }
                                            if (d.vote_average > 0.1) {
                                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                                    Icon(Icons.Rounded.Star, contentDescription = null, tint = GrinchColors.Warning, modifier = Modifier.size(14.dp))
                                                    Text(String.format(Locale.US, "%.1f", d.vote_average), color = GrinchColors.TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                                                }
                                            }
                                            val runtimeText = when {
                                                type == "movie" && (d.runtime ?: 0) > 0 -> "${d.runtime} min"
                                                type == "tv" && (d.number_of_seasons ?: 0) > 0 -> "${d.number_of_seasons} saison${if ((d.number_of_seasons ?: 0) > 1) "s" else ""}"
                                                else -> ""
                                            }
                                            if (runtimeText.isNotEmpty()) {
                                                Text(runtimeText, color = GrinchColors.TextSecondary, fontSize = 13.sp)
                                            }
                                            if (d.isAnime) {
                                                Text(
                                                    text = "ANIME",
                                                    color = GrinchColors.OnAccent,
                                                    fontSize = 10.sp,
                                                    fontWeight = FontWeight.ExtraBold,
                                                    modifier = Modifier
                                                        .background(GrinchColors.AccentBright, RoundedCornerShape(4.dp))
                                                        .padding(horizontal = 6.dp, vertical = 2.dp)
                                                )
                                            }
                                        }
                                        if (d.genres.isNotEmpty()) {
                                            Text(
                                                text = d.genres.take(4).joinToString(" · ") { it.name },
                                                color = GrinchColors.AccentBright,
                                                fontSize = 12.sp,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        // Action Buttons + Overview
                        item {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 20.dp, vertical = 8.dp),
                                verticalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                                ) {
                                    // Play button
                                    Row(
                                        modifier = Modifier
                                            .tvFocusable(shape = RoundedCornerShape(9.dp), onClick = {
                                                viewModel.playMedia(
                                                    PlaybackTarget(
                                                        id = d.id,
                                                        type = type,
                                                        title = d.displayTitle,
                                                        posterPath = d.poster_path,
                                                        backdropPath = d.backdrop_path,
                                                        releaseYear = d.releaseYear,
                                                        season = selectedSeason,
                                                        episode = 1,
                                                        isAnime = d.isAnime
                                                    )
                                                )
                                            })
                                            .background(GrinchColors.Accent, RoundedCornerShape(9.dp))
                                            .padding(horizontal = 18.dp, vertical = 10.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Icon(Icons.Rounded.PlayArrow, contentDescription = null, tint = GrinchColors.OnAccent, modifier = Modifier.size(20.dp))
                                        Text(
                                            text = if (type == "tv") "Regarder S${selectedSeason} E1" else "Regarder",
                                            color = GrinchColors.OnAccent,
                                            fontWeight = FontWeight.Bold,
                                            fontSize = 13.sp
                                        )
                                    }

                                    // Watchlist button
                                    Row(
                                        modifier = Modifier
                                            .tvFocusable(
                                                shape = RoundedCornerShape(9.dp),
                                                unfocusedBorderColor = if (inWatchlist) GrinchColors.Accent else GrinchColors.BorderLight,
                                                onClick = {
                                                    viewModel.toggleWatchlist(
                                                        WatchlistItem(
                                                            id = d.id,
                                                            type = type,
                                                            title = d.displayTitle,
                                                            poster_path = d.poster_path,
                                                            backdrop_path = d.backdrop_path,
                                                            vote_average = d.vote_average,
                                                            release_year = d.releaseYear
                                                        )
                                                    )
                                                }
                                            )
                                            .background(
                                                if (inWatchlist) GrinchColors.AccentSoft else GrinchColors.SurfaceElevated,
                                                RoundedCornerShape(9.dp)
                                            )
                                            .padding(horizontal = 14.dp, vertical = 10.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Icon(
                                            if (inWatchlist) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                                            contentDescription = null,
                                            tint = if (inWatchlist) GrinchColors.AccentBright else GrinchColors.TextPrimary,
                                            modifier = Modifier.size(18.dp)
                                        )
                                        Text(
                                            if (inWatchlist) "Dans Ma liste" else "Ma liste",
                                            color = GrinchColors.TextPrimary,
                                            fontWeight = FontWeight.SemiBold,
                                            fontSize = 13.sp
                                        )
                                    }

                                    // Trailer button
                                    if (!trailerKey.isNullOrBlank()) {
                                        Row(
                                            modifier = Modifier
                                                .tvFocusable(
                                                    shape = RoundedCornerShape(9.dp),
                                                    unfocusedBorderColor = GrinchColors.BorderLight,
                                                    onClick = {
                                                        runCatching {
                                                            context.startActivity(
                                                                Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=$trailerKey"))
                                                            )
                                                        }
                                                    }
                                                )
                                                .background(GrinchColors.SurfaceElevated, RoundedCornerShape(9.dp))
                                                .padding(horizontal = 14.dp, vertical = 10.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                                        ) {
                                            Icon(Icons.Rounded.Movie, contentDescription = null, tint = GrinchColors.TextPrimary, modifier = Modifier.size(18.dp))
                                            Text("Bande-annonce", color = GrinchColors.TextPrimary, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                                        }
                                    }

                                    // Discord Request button
                                    Row(
                                        modifier = Modifier
                                            .tvFocusable(
                                                shape = RoundedCornerShape(9.dp),
                                                unfocusedBorderColor = GrinchColors.BorderLight,
                                                onClick = {
                                                    viewModel.openRequest(
                                                        RequestModalTarget(
                                                            type = type,
                                                            id = d.id,
                                                            title = d.displayTitle,
                                                            year = d.releaseYear,
                                                            posterPath = d.poster_path,
                                                            seasonNumber = if (type == "tv") selectedSeason else null
                                                        )
                                                    )
                                                }
                                            )
                                            .background(GrinchColors.SurfaceElevated, RoundedCornerShape(9.dp))
                                            .padding(horizontal = 14.dp, vertical = 10.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Icon(Icons.Rounded.Send, contentDescription = null, tint = GrinchColors.AccentBright, modifier = Modifier.size(16.dp))
                                        Text("Demander", color = GrinchColors.TextPrimary, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                                    }
                                }

                                if (d.overview.isNotBlank()) {
                                    Text(
                                        text = d.overview,
                                        color = GrinchColors.TextSecondary,
                                        fontSize = 13.5.sp,
                                        lineHeight = 20.sp
                                    )
                                }
                            }
                        }

                        // Seasons & Episodes (TV / Anime)
                        if (type == "tv" && validSeasons.isNotEmpty()) {
                            item {
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(top = 12.dp),
                                    verticalArrangement = Arrangement.spacedBy(10.dp)
                                ) {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(horizontal = 20.dp),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text("Épisodes", style = MaterialTheme.typography.titleLarge)
                                        if (episodes.isNotEmpty()) {
                                            val allWatched = episodes.all { epWatchedList.contains("${selectedSeason}x${it.episode_number}") }
                                            Row(
                                                modifier = Modifier
                                                    .tvFocusable(
                                                        shape = RoundedCornerShape(7.dp),
                                                        unfocusedBorderColor = GrinchColors.BorderLight,
                                                        onClick = {
                                                            viewModel.markSeasonWatched(
                                                                id,
                                                                selectedSeason,
                                                                episodes.map { it.episode_number },
                                                                !allWatched
                                                            )
                                                        }
                                                    )
                                                    .background(GrinchColors.SurfaceElevated, RoundedCornerShape(7.dp))
                                                    .padding(horizontal = 10.dp, vertical = 6.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(5.dp)
                                            ) {
                                                Icon(
                                                    if (allWatched) Icons.Rounded.CheckCircle else Icons.Rounded.Check,
                                                    contentDescription = null,
                                                    tint = GrinchColors.AccentBright,
                                                    modifier = Modifier.size(15.dp)
                                                )
                                                Text(
                                                    if (allWatched) "Saison vue" else "Marquer saison vue",
                                                    color = GrinchColors.TextPrimary,
                                                    fontSize = 11.sp,
                                                    fontWeight = FontWeight.SemiBold
                                                )
                                            }
                                        }
                                    }

                                    LazyRow(
                                        contentPadding = PaddingValues(horizontal = 20.dp),
                                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                                    ) {
                                        items(validSeasons, key = { it.season_number }) { s ->
                                            FilterChipItem(
                                                label = "Saison ${s.season_number}",
                                                selected = s.season_number == selectedSeason,
                                                onClick = { selectedSeason = s.season_number }
                                            )
                                        }
                                    }
                                }
                            }

                            if (episodesLoading) {
                                item {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(24.dp),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        CircularProgressIndicator(color = GrinchColors.AccentBright, modifier = Modifier.size(24.dp))
                                    }
                                }
                            } else {
                                items(episodes, key = { "${selectedSeason}x${it.episode_number}" }) { ep ->
                                    val epKey = "${selectedSeason}x${ep.episode_number}"
                                    val watched = epWatchedList.contains(epKey)
                                    val minProg = epProg[epKey] ?: 0
                                    val minDur = epDur[epKey] ?: ep.runtime ?: 0
                                    val frac = if (minDur > 0 && minProg > 0) (minProg.toFloat() / minDur).coerceIn(0f, 1f) else 0f

                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(horizontal = 20.dp, vertical = 5.dp)
                                            .tvFocusable(
                                                shape = RoundedCornerShape(10.dp),
                                                focusedScale = 1.01f,
                                                unfocusedBorderColor = if (watched) GrinchColors.Accent.copy(alpha = 0.4f) else GrinchColors.Border,
                                                onClick = {
                                                    viewModel.playMedia(
                                                        PlaybackTarget(
                                                            id = d.id,
                                                            type = "tv",
                                                            title = d.displayTitle,
                                                            posterPath = d.poster_path,
                                                            backdropPath = d.backdrop_path,
                                                            releaseYear = d.releaseYear,
                                                            season = selectedSeason,
                                                            episode = ep.episode_number,
                                                            progressMinutes = minProg.takeIf { it > 0 },
                                                            durationMinutes = minDur.takeIf { it > 0 },
                                                            isAnime = d.isAnime
                                                        )
                                                    )
                                                }
                                            )
                                            .background(GrinchColors.Surface, RoundedCornerShape(10.dp))
                                            .padding(10.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .width(120.dp)
                                                .aspectRatio(16f / 9f)
                                                .clip(RoundedCornerShape(7.dp))
                                                .background(GrinchColors.SurfaceElevated)
                                        ) {
                                            AsyncImage(
                                                model = ep.stillUrl() ?: d.backdropUrl("w780"),
                                                contentDescription = ep.name,
                                                contentScale = ContentScale.Crop,
                                                modifier = Modifier.fillMaxSize()
                                            )
                                            if (frac > 0f) {
                                                Box(
                                                    modifier = Modifier
                                                        .align(Alignment.BottomStart)
                                                        .fillMaxWidth()
                                                        .padding(horizontal = 4.dp, vertical = 4.dp)
                                                ) {
                                                    LiveEpgProgressBar(progress = frac, height = 4.dp)
                                                }
                                            }
                                        }

                                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                            Text(
                                                text = "E${ep.episode_number} · ${ep.name.ifBlank { "Épisode ${ep.episode_number}" }}",
                                                color = if (watched) GrinchColors.AccentBright else GrinchColors.TextPrimary,
                                                fontWeight = FontWeight.SemiBold,
                                                fontSize = 13.sp,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                            if (ep.overview.isNotBlank()) {
                                                Text(
                                                    text = ep.overview,
                                                    color = GrinchColors.TextSecondary,
                                                    fontSize = 11.5.sp,
                                                    maxLines = 2,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                            }
                                            if (ep.runtime != null && ep.runtime > 0) {
                                                Text("${ep.runtime} min", color = GrinchColors.TextMuted, fontSize = 10.sp)
                                            }
                                        }

                                        Box(
                                            modifier = Modifier
                                                .tvFocusable(
                                                    shape = CircleShape,
                                                    unfocusedBorderColor = if (watched) GrinchColors.AccentBright else GrinchColors.BorderLight,
                                                    onClick = { viewModel.toggleEpisodeWatched(id, selectedSeason, ep.episode_number) }
                                                )
                                                .background(
                                                    if (watched) GrinchColors.AccentSoft else GrinchColors.SurfaceElevated,
                                                    CircleShape
                                                )
                                                .padding(7.dp)
                                        ) {
                                            Icon(
                                                imageVector = Icons.Rounded.Check,
                                                contentDescription = "Vu",
                                                tint = if (watched) GrinchColors.AccentBright else GrinchColors.TextMuted,
                                                modifier = Modifier.size(16.dp)
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        // Cast (clickable -> Person filmography)
                        val cast = d.credits?.cast.orEmpty().take(18)
                        if (cast.isNotEmpty()) {
                            item {
                                Column(modifier = Modifier.padding(top = 18.dp)) {
                                    Text(
                                        text = "Distribution",
                                        style = MaterialTheme.typography.titleLarge,
                                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp)
                                    )
                                    LazyRow(
                                        contentPadding = PaddingValues(horizontal = 20.dp, vertical = 6.dp),
                                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                                    ) {
                                        items(cast, key = { it.id }) { member ->
                                            Column(
                                                modifier = Modifier
                                                    .width(96.dp)
                                                    .tvFocusable(
                                                        shape = RoundedCornerShape(10.dp),
                                                        unfocusedBorderColor = GrinchColors.Border,
                                                        onClick = { viewModel.openPerson(member.id) }
                                                    )
                                                    .background(GrinchColors.Surface, RoundedCornerShape(10.dp))
                                                    .padding(6.dp),
                                                horizontalAlignment = Alignment.CenterHorizontally,
                                                verticalArrangement = Arrangement.spacedBy(5.dp)
                                            ) {
                                                Box(
                                                    modifier = Modifier
                                                        .size(66.dp)
                                                        .clip(CircleShape)
                                                        .background(GrinchColors.SurfaceElevated),
                                                    contentAlignment = Alignment.Center
                                                ) {
                                                    if (member.profileUrl() != null) {
                                                        AsyncImage(
                                                            model = member.profileUrl(),
                                                            contentDescription = member.name,
                                                            contentScale = ContentScale.Crop,
                                                            modifier = Modifier.fillMaxSize()
                                                        )
                                                    } else {
                                                        Icon(Icons.Rounded.Person, contentDescription = null, tint = GrinchColors.TextMuted)
                                                    }
                                                }
                                                Text(
                                                    text = member.name,
                                                    color = GrinchColors.TextPrimary,
                                                    fontSize = 11.sp,
                                                    fontWeight = FontWeight.SemiBold,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                                if (member.character.isNotBlank()) {
                                                    Text(
                                                        text = member.character,
                                                        color = GrinchColors.TextMuted,
                                                        fontSize = 10.sp,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        // Collection / Franchise
                        if (collectionParts.size > 1) {
                            item {
                                Spacer(Modifier.height(14.dp))
                                MediaCarouselRow(
                                    title = collectionName ?: "Dans la même saga",
                                    items = collectionParts,
                                    cardWidth = 128.dp,
                                    onSelect = { viewModel.openDetail("movie", it.id) }
                                )
                            }
                        }

                        // Recommendations
                        if (recs.isNotEmpty()) {
                            item {
                                Spacer(Modifier.height(14.dp))
                                MediaCarouselRow(
                                    title = "Titres similaires",
                                    items = recs,
                                    cardWidth = 128.dp,
                                    onSelect = { viewModel.openDetail(it.resolvedType(type), it.id) }
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun PersonFilmographyModal(
    personId: Int,
    viewModel: MainViewModel,
    onDismiss: () -> Unit
) {
    var person by remember(personId) { mutableStateOf<TmdbPersonDetails?>(null) }
    var loading by remember(personId) { mutableStateOf(true) }

    LaunchedEffect(personId) {
        loading = true
        person = viewModel.fetchPerson(personId).getOrNull()
        loading = false
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(GrinchColors.Background)
                .padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Box(
                    modifier = Modifier
                        .tvFocusable(shape = CircleShape, unfocusedBorderColor = GrinchColors.Border, onClick = onDismiss)
                        .background(GrinchColors.SurfaceElevated, CircleShape)
                        .padding(8.dp)
                ) {
                    Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "Retour", tint = GrinchColors.TextPrimary)
                }
                Text(person?.name ?: "Filmographie", style = MaterialTheme.typography.headlineMedium)
            }

            if (loading) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = GrinchColors.AccentBright)
                }
            } else if (person != null) {
                val p = person!!
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(130.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.fillMaxSize()
                ) {
                    items(p.credits, key = { "${it.resolvedType()}-${it.id}" }) { m ->
                        MediaPosterCard(
                            media = m,
                            width = null,
                            onClick = {
                                onDismiss()
                                viewModel.openDetail(m.resolvedType(), m.id)
                            }
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun SessionModal(
    viewModel: MainViewModel,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val isTv = remember { isTvDevice(context) }
    val session by viewModel.session.collectAsState()
    val scope = rememberCoroutineScope()

    var isSignUp by remember { mutableStateOf(false) }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth(0.88f)
                .clip(RoundedCornerShape(14.dp))
                .background(GrinchColors.Surface)
                .border(1.dp, GrinchColors.BorderLight, RoundedCornerShape(14.dp))
                .padding(22.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = if (session != null) "Ma session" else if (isSignUp) "Créer une session" else "Connexion",
                    style = MaterialTheme.typography.titleLarge
                )
                Box(
                    modifier = Modifier
                        .tvFocusable(shape = CircleShape, onClick = onDismiss)
                        .background(GrinchColors.SurfaceElevated, CircleShape)
                        .padding(6.dp)
                ) {
                    Icon(Icons.Rounded.Close, contentDescription = "Fermer", tint = GrinchColors.TextPrimary)
                }
            }

            if (session != null) {
                Text(
                    text = "Connecté en tant que ${session!!.username}",
                    color = GrinchColors.AccentBright,
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp
                )
                Text(
                    text = "Votre liste, votre historique, vos épisodes vus et vos chaînes favorites sont synchronisés avec la version Web et EXE.",
                    color = GrinchColors.TextSecondary,
                    fontSize = 13.sp
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .tvFocusable(shape = RoundedCornerShape(10.dp), onClick = {
                            viewModel.signOutSession()
                            onDismiss()
                        })
                        .background(GrinchColors.DangerSoft, RoundedCornerShape(10.dp))
                        .padding(vertical = 11.dp),
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(Icons.AutoMirrored.Rounded.Logout, contentDescription = null, tint = GrinchColors.Danger, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text("Se déconnecter", color = GrinchColors.Danger, fontWeight = FontWeight.Bold)
                }
            } else {
                Text(
                    text = "Connectez-vous pour retrouver vos favoris et votre progression sur tous vos appareils.",
                    color = GrinchColors.TextSecondary,
                    fontSize = 13.sp
                )
                NativeInputField(
                    value = username,
                    onValueChange = { username = it },
                    placeholder = "Nom d'utilisateur",
                    isTv = isTv
                )
                NativeInputField(
                    value = password,
                    onValueChange = { password = it },
                    placeholder = "Mot de passe (6 car. min.)",
                    isPassword = true,
                    isTv = isTv
                )
                if (!errorMsg.isNullOrBlank()) {
                    Text(errorMsg!!, color = GrinchColors.Danger, fontSize = 12.sp)
                }
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .tvFocusable(shape = RoundedCornerShape(10.dp), enabled = !busy, onClick = {
                            busy = true
                            errorMsg = null
                            scope.launch {
                                val res = if (isSignUp) viewModel.signUpSession(username, password)
                                else viewModel.signInSession(username, password)
                                busy = false
                                res.onSuccess { onDismiss() }
                                    .onFailure { errorMsg = it.message ?: "Erreur" }
                            }
                        })
                        .background(GrinchColors.Accent, RoundedCornerShape(10.dp))
                        .padding(vertical = 11.dp),
                    contentAlignment = Alignment.Center
                ) {
                    if (busy) {
                        CircularProgressIndicator(color = GrinchColors.OnAccent, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                    } else {
                        Text(
                            if (isSignUp) "Créer la session" else "Se connecter",
                            color = GrinchColors.OnAccent,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .tvFocusable(shape = RoundedCornerShape(8.dp), onClick = {
                            isSignUp = !isSignUp
                            errorMsg = null
                        })
                        .padding(vertical = 6.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        if (isSignUp) "Déjà un compte ? Se connecter" else "Pas encore de compte ? Créer une session",
                        color = GrinchColors.AccentBright,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }
    }
}

@Composable
fun SettingsModal(
    viewModel: MainViewModel,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val isTv = remember { isTvDevice(context) }
    val config by viewModel.streamConfig.collectAsState()
    val updateStatus by viewModel.updateStatus.collectAsState()

    var unlocked by remember { mutableStateOf(false) }
    var code by remember { mutableStateOf("") }
    var codeError by remember { mutableStateOf(false) }

    var heiwa by remember(config) { mutableStateOf(config.heiwaBaseUrl) }
    var blinkUrl by remember(config) { mutableStateOf(config.blinkFluxBaseUrl) }
    var blinkKey by remember(config) { mutableStateOf(config.blinkFluxApiKey) }
    var moviez by remember(config) { mutableStateOf(config.moviezBaseUrl) }
    var nyxora by remember(config) { mutableStateOf(config.nyxoraBaseUrl) }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth(0.9f)
                .heightIn(max = 600.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(GrinchColors.Surface)
                .border(1.dp, GrinchColors.BorderLight, RoundedCornerShape(14.dp))
                .verticalScroll(rememberScrollState())
                .padding(22.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Paramètres", style = MaterialTheme.typography.titleLarge)
                Box(
                    modifier = Modifier
                        .tvFocusable(shape = CircleShape, onClick = onDismiss)
                        .background(GrinchColors.SurfaceElevated, CircleShape)
                        .padding(6.dp)
                ) {
                    Icon(Icons.Rounded.Close, contentDescription = "Fermer", tint = GrinchColors.TextPrimary)
                }
            }

            // Version & Auto-updater
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(GrinchColors.SurfaceElevated, RoundedCornerShape(10.dp))
                    .border(1.dp, GrinchColors.Border, RoundedCornerShape(10.dp))
                    .padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column {
                    Text(
                        text = "GrinchTV Natif ${updateStatus?.currentTag ?: ""}",
                        color = GrinchColors.TextPrimary,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 13.sp
                    )
                    Text(
                        text = when (updateStatus?.state) {
                            "checking" -> "Vérification en cours..."
                            "up_to_date" -> "Vous avez la dernière version"
                            "downloading" -> "Téléchargement ${updateStatus?.progress ?: 0}%"
                            "error" -> updateStatus?.error ?: "Erreur de vérification"
                            else -> "Mises à jour automatiques GitHub"
                        },
                        color = GrinchColors.TextSecondary,
                        fontSize = 11.sp
                    )
                }
                Row(
                    modifier = Modifier
                        .tvFocusable(shape = RoundedCornerShape(8.dp), onClick = { viewModel.triggerUpdateCheck() })
                        .background(GrinchColors.Accent, RoundedCornerShape(8.dp))
                        .padding(horizontal = 12.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(Icons.Rounded.Refresh, contentDescription = null, tint = GrinchColors.OnAccent, modifier = Modifier.size(16.dp))
                    Text("Vérifier", color = GrinchColors.OnAccent, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                }
            }

            if (!unlocked) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(Icons.Rounded.Lock, contentDescription = null, tint = GrinchColors.AccentBright, modifier = Modifier.size(16.dp))
                    Text("Sources vidéo protégées par code", color = GrinchColors.TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                }
                NativeInputField(
                    value = code,
                    onValueChange = { code = it; codeError = false },
                    placeholder = "Entrez le code d'accès",
                    isPassword = true,
                    isTv = isTv
                )
                if (codeError) {
                    Text("Code incorrect.", color = GrinchColors.Danger, fontSize = 12.sp)
                }
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .tvFocusable(shape = RoundedCornerShape(9.dp), onClick = {
                            if (code.trim().equals("GrinchTV", ignoreCase = true)) {
                                unlocked = true
                            } else {
                                codeError = true
                            }
                        })
                        .background(GrinchColors.SurfaceElevated, RoundedCornerShape(9.dp))
                        .border(1.dp, GrinchColors.Accent, RoundedCornerShape(9.dp))
                        .padding(vertical = 10.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text("Déverrouiller les sources", color = GrinchColors.AccentBright, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                }
            } else {
                Text("HeiwaStream URL", color = GrinchColors.TextSecondary, fontSize = 11.sp)
                NativeInputField(value = heiwa, onValueChange = { heiwa = it }, placeholder = "https://heiwastream.fr", isTv = isTv)

                Text("BlinkFlux API URL", color = GrinchColors.TextSecondary, fontSize = 11.sp)
                NativeInputField(value = blinkUrl, onValueChange = { blinkUrl = it }, placeholder = "https://blinkflux.lol/api/v1/index.php", isTv = isTv)

                Text("BlinkFlux Clé API", color = GrinchColors.TextSecondary, fontSize = 11.sp)
                NativeInputField(value = blinkKey, onValueChange = { blinkKey = it }, placeholder = "Clé API BlinkFlux", isTv = isTv)

                Text("Moviez URL", color = GrinchColors.TextSecondary, fontSize = 11.sp)
                NativeInputField(value = moviez, onValueChange = { moviez = it }, placeholder = "https://api.moviez.ac", isTv = isTv)

                Text("Nyxora URL", color = GrinchColors.TextSecondary, fontSize = 11.sp)
                NativeInputField(value = nyxora, onValueChange = { nyxora = it }, placeholder = "https://api.nyxora.tv", isTv = isTv)

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .tvFocusable(shape = RoundedCornerShape(10.dp), onClick = {
                            viewModel.saveStreamConfig(
                                StreamConfig(
                                    heiwaBaseUrl = heiwa,
                                    blinkFluxBaseUrl = blinkUrl,
                                    blinkFluxApiKey = blinkKey,
                                    moviezBaseUrl = moviez,
                                    nyxoraBaseUrl = nyxora
                                )
                            )
                            onDismiss()
                        })
                        .background(GrinchColors.Accent, RoundedCornerShape(10.dp))
                        .padding(vertical = 11.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text("Enregistrer", color = GrinchColors.OnAccent, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
fun RequestMediaModal(
    target: RequestModalTarget,
    viewModel: MainViewModel,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val isTv = remember { isTvDevice(context) }
    val scope = rememberCoroutineScope()
    var note by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var feedback by remember { mutableStateOf<String?>(null) }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth(0.88f)
                .clip(RoundedCornerShape(14.dp))
                .background(GrinchColors.Surface)
                .border(1.dp, GrinchColors.BorderLight, RoundedCornerShape(14.dp))
                .padding(22.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("Signaler / Demander ce contenu", style = MaterialTheme.typography.titleLarge)
            Text(
                text = "${target.title}${if (target.year.isNotBlank()) " (${target.year})" else ""}",
                color = GrinchColors.AccentBright,
                fontWeight = FontWeight.SemiBold,
                fontSize = 14.sp
            )
            NativeInputField(
                value = note,
                onValueChange = { note = it },
                placeholder = "Précision (ex: épisode manquant, problème VF…)",
                isTv = isTv
            )
            if (feedback != null) {
                Text(feedback!!, color = GrinchColors.TextSecondary, fontSize = 12.sp)
            }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .tvFocusable(shape = RoundedCornerShape(9.dp), unfocusedBorderColor = GrinchColors.BorderLight, onClick = onDismiss)
                        .background(GrinchColors.SurfaceElevated, RoundedCornerShape(9.dp))
                        .padding(vertical = 10.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text("Annuler", color = GrinchColors.TextPrimary, fontWeight = FontWeight.SemiBold)
                }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .tvFocusable(shape = RoundedCornerShape(9.dp), enabled = !busy, onClick = {
                            busy = true
                            scope.launch {
                                val res = viewModel.sendDiscordRequest(target, note)
                                busy = false
                                res.onSuccess {
                                    viewModel.showToast("Demande envoyée !")
                                    onDismiss()
                                }.onFailure {
                                    feedback = it.message ?: "Impossible d'envoyer"
                                }
                            }
                        })
                        .background(GrinchColors.Accent, RoundedCornerShape(9.dp))
                        .padding(vertical = 10.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(if (busy) "Envoi..." else "Envoyer", color = GrinchColors.OnAccent, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

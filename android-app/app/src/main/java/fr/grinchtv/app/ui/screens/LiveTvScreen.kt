package fr.grinchtv.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Fullscreen
import androidx.compose.material.icons.rounded.NightlightRound
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Tv
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import fr.grinchtv.app.data.IptvChannel
import fr.grinchtv.app.ui.MainViewModel
import fr.grinchtv.app.ui.components.ChannelLogoBox
import fr.grinchtv.app.ui.components.FilterChipItem
import fr.grinchtv.app.ui.components.LiveEpgProgressBar
import fr.grinchtv.app.ui.components.NativeInputField
import fr.grinchtv.app.ui.components.formatEpgTime
import fr.grinchtv.app.ui.theme.GrinchColors
import fr.grinchtv.app.ui.theme.isTvDevice
import fr.grinchtv.app.ui.theme.tvFocusable
import kotlinx.coroutines.delay
import java.util.Calendar

@Composable
fun LiveTvScreen(
    viewModel: MainViewModel,
    isWide: Boolean
) {
    val context = LocalContext.current
    val isTv = remember { isTvDevice(context) }
    val channels by viewModel.channels.collectAsState()
    val channelsLoading by viewModel.channelsLoading.collectAsState()
    val activeChannel by viewModel.activeChannel.collectAsState()
    val favorites by viewModel.tvFavorites.collectAsState()
    val epgGuide by viewModel.epgGuide.collectAsState()

    var searchQuery by remember { mutableStateOf("") }
    var selectedCategory by remember { mutableStateOf("Toutes") }
    var tonightMode by remember { mutableStateOf(false) }
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }

    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000L)
            nowMs = System.currentTimeMillis()
        }
    }

    val categories = remember(channels) {
        val preferred = listOf("Généralistes", "Info", "Sport", "Cinéma & Séries", "Documentaire", "Jeunesse", "Divertissement", "Musique", "Régionales")
        val present = channels.map { it.group }.toSet()
        buildList {
            add("Toutes")
            add("Favoris")
            preferred.forEach { if (present.contains(it)) add(it) }
            present.sorted().forEach { if (!contains(it)) add(it) }
        }
    }

    val filtered = remember(channels, selectedCategory, searchQuery, favorites) {
        val q = searchQuery.trim().lowercase()
        channels.filter { ch ->
            val catOk = when (selectedCategory) {
                "Toutes" -> true
                "Favoris" -> favorites.contains(ch.id)
                else -> ch.group == selectedCategory
            }
            val searchOk = q.isEmpty() ||
                ch.name.lowercase().contains(q) ||
                ch.group.lowercase().contains(q) ||
                ch.channelNumber?.toString() == q
            catOk && searchOk
        }
    }

    val tonightTargetMs = remember(nowMs) {
        Calendar.getInstance().apply {
            timeInMillis = nowMs
            set(Calendar.HOUR_OF_DAY, 21)
            set(Calendar.MINUTE, 15)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }.timeInMillis
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(top = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        // Header row
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("TV en direct", style = MaterialTheme.typography.headlineMedium)
                Text(
                    text = "${filtered.size}",
                    color = GrinchColors.OnAccent,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .background(GrinchColors.AccentBright, RoundedCornerShape(6.dp))
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                )
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(
                    modifier = Modifier
                        .tvFocusable(
                            shape = RoundedCornerShape(8.dp),
                            unfocusedBorderColor = if (tonightMode) GrinchColors.AccentBright else GrinchColors.BorderLight,
                            onClick = { tonightMode = !tonightMode }
                        )
                        .background(if (tonightMode) GrinchColors.Accent else GrinchColors.SurfaceElevated, RoundedCornerShape(8.dp))
                        .padding(horizontal = 11.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(
                        Icons.Rounded.NightlightRound,
                        contentDescription = null,
                        tint = if (tonightMode) GrinchColors.OnAccent else GrinchColors.AccentBright,
                        modifier = Modifier.size(16.dp)
                    )
                    Text(
                        "Ce soir",
                        color = if (tonightMode) GrinchColors.OnAccent else GrinchColors.TextPrimary,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 12.sp
                    )
                }

                if (activeChannel != null) {
                    Row(
                        modifier = Modifier
                            .tvFocusable(shape = RoundedCornerShape(8.dp), onClick = { viewModel.openTvPlayer(activeChannel) })
                            .background(GrinchColors.Accent, RoundedCornerShape(8.dp))
                            .padding(horizontal = 11.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        Icon(Icons.Rounded.Fullscreen, contentDescription = null, tint = GrinchColors.OnAccent, modifier = Modifier.size(17.dp))
                        if (isWide) {
                            Text("Plein écran", color = GrinchColors.OnAccent, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                        }
                    }
                }

                Box(
                    modifier = Modifier
                        .tvFocusable(shape = RoundedCornerShape(8.dp), unfocusedBorderColor = GrinchColors.Border, onClick = {
                            viewModel.loadChannels()
                            viewModel.loadEpgGuide()
                        })
                        .background(GrinchColors.SurfaceElevated, RoundedCornerShape(8.dp))
                        .padding(7.dp)
                ) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "Actualiser", tint = GrinchColors.TextSecondary, modifier = Modifier.size(17.dp))
                }
            }
        }

        // Inline search bar (keyboard only opens on explicit OK/click on TV!)
        Box(modifier = Modifier.padding(horizontal = 16.dp)) {
            NativeInputField(
                value = searchQuery,
                onValueChange = { searchQuery = it },
                placeholder = if (isTv) "Appuyez sur OK pour chercher une chaîne ou un numéro…" else "Rechercher une chaîne TV ou un numéro…",
                isTv = isTv
            )
        }

        // Categories strip
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(7.dp)
        ) {
            items(categories, key = { it }) { cat ->
                FilterChipItem(
                    label = if (cat == "Favoris") "Favoris (${favorites.size})" else cat,
                    selected = selectedCategory == cat,
                    onClick = { selectedCategory = cat }
                )
            }
        }

        if (channelsLoading && channels.isEmpty()) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    CircularProgressIndicator(color = GrinchColors.AccentBright)
                    Text("Chargement des chaînes françaises…", color = GrinchColors.TextSecondary, fontSize = 13.sp)
                }
            }
        } else if (filtered.isEmpty()) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Rounded.Tv, contentDescription = null, tint = GrinchColors.TextMuted, modifier = Modifier.size(40.dp))
                    Text("Aucune chaîne trouvée", color = GrinchColors.TextSecondary)
                }
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(if (isWide) 270.dp else 230.dp),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(filtered, key = { it.id }) { ch ->
                    ChannelCard(
                        channel = ch,
                        logoUrl = viewModel.getChannelLogo(ch),
                        isFavorite = favorites.contains(ch.id),
                        tonightMode = tonightMode,
                        nowNext = viewModel.getNowNext(ch, nowMs),
                        tonightProg = if (tonightMode) viewModel.getTonightProgram(ch, tonightTargetMs) else null,
                        onOpen = { viewModel.selectChannel(ch, openFullscreen = true) },
                        onToggleFav = { viewModel.toggleTvFavorite(ch.id) }
                    )
                }
            }
        }
    }
}

@Composable
private fun ChannelCard(
    channel: IptvChannel,
    logoUrl: String,
    isFavorite: Boolean,
    tonightMode: Boolean,
    nowNext: fr.grinchtv.app.data.EpgNowNext,
    tonightProg: fr.grinchtv.app.data.EpgProgramItem?,
    onOpen: () -> Unit,
    onToggleFav: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .tvFocusable(
                shape = RoundedCornerShape(11.dp),
                focusedScale = 1.03f,
                unfocusedBorderColor = GrinchColors.Border,
                onClick = onOpen
            )
            .background(GrinchColors.Surface, RoundedCornerShape(11.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(11.dp)
        ) {
            ChannelLogoBox(name = channel.name, logoUrl = logoUrl, size = 46.dp)
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    channel.channelNumber?.let {
                        Text("#$it", color = GrinchColors.AccentBright, fontWeight = FontWeight.ExtraBold, fontSize = 11.sp)
                    }
                    Text(
                        text = channel.name,
                        color = GrinchColors.TextPrimary,
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                Text(
                    text = "${channel.group} · ${channel.allStreams.size} flux",
                    color = GrinchColors.TextMuted,
                    fontSize = 10.sp,
                    maxLines = 1
                )
            }
            Box(
                modifier = Modifier
                    .tvFocusable(shape = CircleShape, onClick = onToggleFav)
                    .padding(5.dp)
            ) {
                Icon(
                    imageVector = if (isFavorite) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
                    contentDescription = "Favori",
                    tint = if (isFavorite) GrinchColors.Danger else GrinchColors.TextMuted,
                    modifier = Modifier.size(18.dp)
                )
            }
        }

        if (tonightMode) {
            if (tonightProg != null) {
                Text(
                    text = "Ce soir ${formatEpgTime(tonightProg.start)} · ${tonightProg.title}",
                    color = GrinchColors.AccentBright,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if (tonightProg.description.isNotBlank()) {
                    Text(
                        text = tonightProg.description,
                        color = GrinchColors.TextSecondary,
                        fontSize = 10.5.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            } else {
                Text("Programme du soir non renseigné", color = GrinchColors.TextMuted, fontSize = 11.sp)
            }
        } else {
            val cur = nowNext.current
            if (cur != null) {
                Text(
                    text = "${formatEpgTime(cur.start)} · ${cur.title}",
                    color = GrinchColors.TextSecondary,
                    fontSize = 11.5.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                LiveEpgProgressBar(progress = nowNext.progress, height = 4.dp)
            } else {
                Text("En direct", color = GrinchColors.TextMuted, fontSize = 11.sp)
                Spacer(Modifier.height(4.dp))
            }
        }
    }
}

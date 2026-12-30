package fr.grinchtv.app.ui.players

import android.net.Uri
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.List
import androidx.compose.material.icons.rounded.ChevronLeft
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Layers
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import fr.grinchtv.app.data.IptvChannel
import fr.grinchtv.app.data.StreamFailureKind
import fr.grinchtv.app.data.StreamHealthStatus
import fr.grinchtv.app.ui.MainViewModel
import fr.grinchtv.app.ui.components.ChannelLogoBox
import fr.grinchtv.app.ui.components.LiveEpgProgressBar
import fr.grinchtv.app.ui.components.NativeInputField
import fr.grinchtv.app.ui.components.formatEpgTime
import fr.grinchtv.app.ui.components.formatRemaining
import fr.grinchtv.app.ui.theme.GrinchColors
import fr.grinchtv.app.ui.theme.isTvDevice
import fr.grinchtv.app.ui.theme.tvFocusable
import kotlinx.coroutines.delay
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

@OptIn(UnstableApi::class)
@Composable
fun LiveTvPlayerScreen(
    viewModel: MainViewModel,
    overlayToggleSignal: Int,
    onClose: () -> Unit
) {
    val context = LocalContext.current
    val isTv = remember { isTvDevice(context) }
    val channels by viewModel.channels.collectAsState()
    val activeChannel by viewModel.activeChannel.collectAsState()
    val favorites by viewModel.tvFavorites.collectAsState()
    val epgGuide by viewModel.epgGuide.collectAsState()
    val healthRev by viewModel.healthRevision.collectAsState()

    val channel = activeChannel ?: channels.firstOrNull()
    if (channel == null) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black),
            contentAlignment = Alignment.Center
        ) {
            Text("Aucune chaîne disponible", color = GrinchColors.TextSecondary)
        }
        return
    }

    val sortedStreams = remember(channel.id, healthRev) { viewModel.getSortedStreams(channel) }
    var streamIndex by remember(channel.id) { mutableIntStateOf(0) }
    var useProxyFallback by remember(channel.id, streamIndex) { mutableStateOf(false) }
    var isBuffering by remember(channel.id) { mutableStateOf(true) }
    var isPlaying by remember { mutableStateOf(true) }
    var streamError by remember(channel.id, streamIndex) { mutableStateOf<String?>(null) }

    var overlayVisible by remember { mutableStateOf(true) }
    var interactionTick by remember { mutableIntStateOf(0) }
    var channelsDrawerOpen by remember { mutableStateOf(false) }
    var fluxDrawerOpen by remember { mutableStateOf(false) }
    var drawerQuery by remember { mutableStateOf("") }
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }

    val activeStream = sortedStreams.getOrNull(streamIndex) ?: channel.allStreams.first()
    val channelIdx = remember(channel.id, channels) { channels.indexOfFirst { it.id == channel.id }.coerceAtLeast(0) }
    val isFav = favorites.contains(channel.id)
    val nowNext = remember(channel.id, epgGuide, nowMs) { viewModel.getNowNext(channel, nowMs) }
    val logoUrl = remember(channel.id, epgGuide) { viewModel.getChannelLogo(channel) }

    // Update live clock every 20s for EPG progress bar
    LaunchedEffect(Unit) {
        while (true) {
            delay(20_000L)
            nowMs = System.currentTimeMillis()
        }
    }

    // Respond to TV remote OK / Menu toggle signal from MainActivity
    LaunchedEffect(overlayToggleSignal) {
        if (overlayToggleSignal > 0 && !channelsDrawerOpen && !fluxDrawerOpen) {
            overlayVisible = !overlayVisible
            if (overlayVisible) interactionTick++
        }
    }

    // Unconditional auto-hide after 3.8s on ALL devices (Mobile, Tablet, TV, Fire Stick)
    LaunchedEffect(overlayVisible, interactionTick, channelsDrawerOpen, fluxDrawerOpen) {
        if (overlayVisible && !channelsDrawerOpen && !fluxDrawerOpen) {
            delay(3800L)
            overlayVisible = false
        }
    }

    val okHttpClient = remember {
        OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }

    val exoPlayer = remember {
        ExoPlayer.Builder(context).build().apply {
            playWhenReady = true
            videoScalingMode = C.VIDEO_SCALING_MODE_SCALE_TO_FIT
        }
    }

    fun bumpOverlay() {
        overlayVisible = true
        interactionTick++
    }

    fun loadCurrentSource(url: String) {
        isBuffering = true
        streamError = null
        val dsFactory = OkHttpDataSource.Factory(okHttpClient)
            .setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        val uri = Uri.parse(url)
        val item = MediaItem.fromUri(uri)
        val lower = url.lowercase()
        val mediaSource = if (lower.contains(".mp4") || lower.contains(".mkv")) {
            ProgressiveMediaSource.Factory(dsFactory).createMediaSource(item)
        } else {
            HlsMediaSource.Factory(dsFactory).setAllowChunklessPreparation(true).createMediaSource(item)
        }
        exoPlayer.setMediaSource(mediaSource)
        exoPlayer.prepare()
        exoPlayer.playWhenReady = true
    }

    // Attach ExoPlayer state & automatic failover listener
    DisposableEffect(channel.id, streamIndex, useProxyFallback) {
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                when (state) {
                    Player.STATE_BUFFERING -> isBuffering = true
                    Player.STATE_READY -> {
                        isBuffering = false
                        streamError = null
                        viewModel.recordStreamHealthy(activeStream.url)
                    }
                    Player.STATE_ENDED -> isBuffering = false
                    else -> {}
                }
            }

            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
            }

            override fun onPlayerError(error: PlaybackException) {
                isBuffering = false
                if (!useProxyFallback && !activeStream.url.startsWith("http://127.0.0.1")) {
                    useProxyFallback = true
                } else {
                    viewModel.recordStreamFailure(activeStream.url, StreamFailureKind.HTTP_HARD)
                    if (streamIndex + 1 < sortedStreams.size) {
                        streamIndex++
                    } else {
                        streamError = "Tous les flux de cette chaîne sont momentanément indisponibles."
                    }
                }
            }
        }
        exoPlayer.addListener(listener)
        val targetUrl = if (useProxyFallback) viewModel.buildProxiedIptvUrl(activeStream.url) else activeStream.url
        loadCurrentSource(targetUrl)

        onDispose {
            exoPlayer.removeListener(listener)
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            exoPlayer.release()
        }
    }

    // Show overlay briefly when changing channel
    LaunchedEffect(channel.id) {
        overlayVisible = true
        interactionTick++
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
    ) {
        // Native Media3 ExoPlayer surface
        AndroidView(
            factory = { ctx ->
                PlayerView(ctx).apply {
                    player = exoPlayer
                    useController = false
                    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                    keepScreenOn = true
                    layoutParams = FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                }
            },
            update = { view ->
                if (view.player != exoPlayer) view.player = exoPlayer
            },
            modifier = Modifier.fillMaxSize()
        )

        // Full-screen tap/click toggle layer (works seamlessly on Mobile, Tablet, and mouse/air-mouse)
        Box(
            modifier = Modifier
                .fillMaxSize()
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null
                ) {
                    if (!channelsDrawerOpen && !fluxDrawerOpen) {
                        overlayVisible = !overlayVisible
                        if (overlayVisible) interactionTick++
                    }
                }
        )

        // Buffering spinner (non-blocking, does NOT keep overlay open!)
        if (isBuffering) {
            Box(
                modifier = Modifier
                    .align(Alignment.Center)
                    .background(Color.Black.copy(alpha = 0.55f), CircleShape)
                    .padding(14.dp)
            ) {
                CircularProgressIndicator(
                    color = GrinchColors.AccentBright,
                    strokeWidth = 3.dp,
                    modifier = Modifier.size(34.dp)
                )
            }
        }

        // Error pill (non-blocking)
        if (streamError != null) {
            Row(
                modifier = Modifier
                    .align(Alignment.Center)
                    .clip(RoundedCornerShape(12.dp))
                    .background(GrinchColors.Surface.copy(alpha = 0.92f))
                    .border(1.dp, GrinchColors.Danger.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(streamError!!, color = GrinchColors.TextPrimary, fontSize = 13.sp)
                Row(
                    modifier = Modifier
                        .tvFocusable(shape = RoundedCornerShape(8.dp), onClick = {
                            streamIndex = 0
                            useProxyFallback = false
                            streamError = null
                            loadCurrentSource(activeStream.url)
                        })
                        .background(GrinchColors.Accent, RoundedCornerShape(8.dp))
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(Icons.Rounded.Refresh, contentDescription = null, tint = GrinchColors.OnAccent, modifier = Modifier.size(15.dp))
                    Text("Réessayer", color = GrinchColors.OnAccent, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                }
            }
        }

        // Auto-hiding broadcast HUD overlay
        AnimatedVisibility(
            visible = overlayVisible,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.fillMaxSize()
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(
                                Color.Black.copy(alpha = 0.72f),
                                Color.Transparent,
                                Color.Transparent,
                                Color.Black.copy(alpha = 0.88f)
                            )
                        )
                    )
            ) {
                // Top action bar
                Row(
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .fillMaxWidth()
                        .padding(horizontal = 18.dp, vertical = 16.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        HudButton(
                            icon = Icons.AutoMirrored.Rounded.ArrowBack,
                            label = "Fermer",
                            onClick = onClose
                        )
                        HudButton(
                            icon = Icons.AutoMirrored.Rounded.List,
                            label = "Chaînes",
                            onClick = {
                                channelsDrawerOpen = true
                                fluxDrawerOpen = false
                                bumpOverlay()
                            }
                        )
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        HudButton(
                            icon = if (isFav) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
                            tint = if (isFav) GrinchColors.Danger else Color.White,
                            onClick = {
                                viewModel.toggleTvFavorite(channel.id)
                                bumpOverlay()
                            }
                        )
                        HudButton(
                            icon = Icons.Rounded.Refresh,
                            onClick = {
                                useProxyFallback = !useProxyFallback
                                bumpOverlay()
                            }
                        )
                    }
                }

                // Bottom EPG broadcast card
                Column(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .padding(horizontal = 18.dp, vertical = 18.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(Color(0xD90E130E))
                        .border(1.dp, GrinchColors.BorderLight, RoundedCornerShape(14.dp))
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(14.dp)
                    ) {
                        ChannelLogoBox(name = channel.name, logoUrl = logoUrl, size = 56.dp)
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    channel.channelNumber?.let {
                                        Text("#$it", color = GrinchColors.AccentBright, fontWeight = FontWeight.ExtraBold, fontSize = 14.sp)
                                    }
                                    Text(
                                        text = channel.name,
                                        color = Color.White,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 17.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                    Box(modifier = Modifier.size(7.dp).clip(CircleShape).background(GrinchColors.Danger))
                                    Text("EN DIRECT", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 10.sp)
                                }
                            }

                            val currentProg = nowNext.current
                            Text(
                                text = currentProg?.title ?: "Programme en direct",
                                color = GrinchColors.TextPrimary,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 14.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )

                            if (currentProg != null) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text(
                                        text = "${formatEpgTime(currentProg.start)} - ${formatEpgTime(currentProg.stop)}",
                                        color = GrinchColors.TextSecondary,
                                        fontSize = 11.sp
                                    )
                                    Text(
                                        text = formatRemaining(currentProg.stop, nowMs),
                                        color = GrinchColors.TextSecondary,
                                        fontSize = 11.sp
                                    )
                                }
                                LiveEpgProgressBar(progress = nowNext.progress, height = 6.dp)
                            }

                            nowNext.next?.let { next ->
                                Text(
                                    text = "À SUIVRE  ${formatEpgTime(next.start)}  ${next.title}",
                                    color = GrinchColors.AccentBright,
                                    fontSize = 11.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }

                    // Bottom control row
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            HudButton(
                                icon = Icons.Rounded.ChevronLeft,
                                onClick = {
                                    viewModel.zapChannel(-1)
                                    bumpOverlay()
                                }
                            )
                            Box(
                                modifier = Modifier
                                    .tvFocusable(shape = RoundedCornerShape(9.dp), onClick = {
                                        if (exoPlayer.isPlaying) exoPlayer.pause() else exoPlayer.play()
                                        bumpOverlay()
                                    })
                                    .background(GrinchColors.Accent, RoundedCornerShape(9.dp))
                                    .padding(horizontal = 12.dp, vertical = 8.dp)
                            ) {
                                Icon(
                                    if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                                    contentDescription = "Lecture/Pause",
                                    tint = GrinchColors.OnAccent,
                                    modifier = Modifier.size(20.dp)
                                )
                            }
                            HudButton(
                                icon = Icons.Rounded.ChevronRight,
                                onClick = {
                                    viewModel.zapChannel(1)
                                    bumpOverlay()
                                }
                            )
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = "${channelIdx + 1} / ${channels.size}",
                                color = GrinchColors.TextSecondary,
                                fontSize = 12.sp
                            )
                            HudButton(
                                icon = Icons.Rounded.Layers,
                                label = "Flux ${streamIndex + 1}/${sortedStreams.size}",
                                onClick = {
                                    fluxDrawerOpen = true
                                    channelsDrawerOpen = false
                                    bumpOverlay()
                                }
                            )
                        }
                    }
                }
            }
        }

        // Right-side Flux Selector Drawer
        if (fluxDrawerOpen) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.5f))
                    .clickable { fluxDrawerOpen = false }
            ) {
                Column(
                    modifier = Modifier
                        .align(Alignment.CenterEnd)
                        .fillMaxHeight()
                        .width(300.dp)
                        .background(GrinchColors.Surface)
                        .border(1.dp, GrinchColors.BorderLight)
                        .clickable(enabled = false) {}
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Flux (${sortedStreams.size})", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        Box(modifier = Modifier.tvFocusable(shape = CircleShape, onClick = { fluxDrawerOpen = false }).padding(4.dp)) {
                            Icon(Icons.Rounded.Close, contentDescription = "Fermer", tint = Color.White)
                        }
                    }
                    LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(sortedStreams.size) { idx ->
                            val s = sortedStreams[idx]
                            val health = viewModel.getStreamHealth(s.url)
                            val active = idx == streamIndex
                            val dotColor = when (health) {
                                StreamHealthStatus.OK -> GrinchColors.AccentBright
                                StreamHealthStatus.DEMOTED -> GrinchColors.Danger
                                StreamHealthStatus.UNKNOWN -> GrinchColors.Warning
                            }
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .tvFocusable(
                                        shape = RoundedCornerShape(9.dp),
                                        unfocusedBorderColor = if (active) GrinchColors.AccentBright else GrinchColors.Border,
                                        onClick = {
                                            streamIndex = idx
                                            useProxyFallback = false
                                            fluxDrawerOpen = false
                                            bumpOverlay()
                                        }
                                    )
                                    .background(if (active) GrinchColors.AccentSoft else GrinchColors.SurfaceElevated, RoundedCornerShape(9.dp))
                                    .padding(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                Box(modifier = Modifier.size(9.dp).clip(CircleShape).background(dotColor))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(s.label, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                                    Text(s.rawName, color = GrinchColors.TextMuted, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                    }
                }
            }
        }

        // Left-side Channels Drawer
        if (channelsDrawerOpen) {
            val filtered = remember(channels, drawerQuery, favorites) {
                val q = drawerQuery.trim().lowercase()
                if (q.isEmpty()) channels else channels.filter {
                    it.name.lowercase().contains(q) || it.group.lowercase().contains(q) || it.channelNumber?.toString() == q
                }
            }
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.5f))
                    .clickable { channelsDrawerOpen = false }
            ) {
                Column(
                    modifier = Modifier
                        .align(Alignment.CenterStart)
                        .fillMaxHeight()
                        .width(320.dp)
                        .background(GrinchColors.Surface)
                        .border(1.dp, GrinchColors.BorderLight)
                        .clickable(enabled = false) {}
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Chaînes (${filtered.size})", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        Box(modifier = Modifier.tvFocusable(shape = CircleShape, onClick = { channelsDrawerOpen = false }).padding(4.dp)) {
                            Icon(Icons.Rounded.Close, contentDescription = "Fermer", tint = Color.White)
                        }
                    }
                    NativeInputField(
                        value = drawerQuery,
                        onValueChange = { drawerQuery = it },
                        placeholder = "Filtrer une chaîne…",
                        isTv = isTv
                    )
                    LazyColumn(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        items(filtered, key = { it.id }) { ch ->
                            val selected = ch.id == channel.id
                            val prog = remember(ch.id, epgGuide) { viewModel.getNowNext(ch, nowMs).current }
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .tvFocusable(
                                        shape = RoundedCornerShape(9.dp),
                                        focusedScale = 1.02f,
                                        unfocusedBorderColor = if (selected) GrinchColors.AccentBright else GrinchColors.Border,
                                        onClick = {
                                            viewModel.selectChannel(ch)
                                            channelsDrawerOpen = false
                                            bumpOverlay()
                                        }
                                    )
                                    .background(if (selected) GrinchColors.AccentSoft else GrinchColors.SurfaceElevated, RoundedCornerShape(9.dp))
                                    .padding(9.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                ChannelLogoBox(name = ch.name, logoUrl = viewModel.getChannelLogo(ch), size = 38.dp)
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = "${ch.channelNumber?.let { "$it. " } ?: ""}${ch.name}",
                                        color = if (selected) GrinchColors.AccentBright else Color.White,
                                        fontWeight = FontWeight.SemiBold,
                                        fontSize = 12.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Text(
                                        text = prog?.title ?: ch.group,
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
    }
}

@Composable
private fun HudButton(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String? = null,
    tint: Color = Color.White,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .tvFocusable(
                shape = RoundedCornerShape(9.dp),
                unfocusedBorderColor = GrinchColors.BorderLight,
                onClick = onClick
            )
            .background(Color(0xB80E130E), RoundedCornerShape(9.dp))
            .padding(horizontal = if (label != null) 12.dp else 9.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Icon(icon, contentDescription = label, tint = tint, modifier = Modifier.size(18.dp))
        if (!label.isNullOrBlank()) {
            Text(label, color = tint, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
        }
    }
}

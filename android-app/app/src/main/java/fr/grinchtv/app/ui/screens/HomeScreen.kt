package fr.grinchtv.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.LiveTv
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import fr.grinchtv.app.data.AppTab
import fr.grinchtv.app.data.PlaybackTarget
import fr.grinchtv.app.data.WatchlistItem
import fr.grinchtv.app.ui.MainViewModel
import fr.grinchtv.app.ui.components.MediaCarouselRow
import fr.grinchtv.app.ui.theme.GrinchColors
import fr.grinchtv.app.ui.theme.tvFocusable
import kotlinx.coroutines.delay
import java.util.Locale

@Composable
fun HomeScreen(
    viewModel: MainViewModel,
    isWide: Boolean
) {
    val home by viewModel.homeData.collectAsState()
    val history by viewModel.history.collectAsState()
    val watchlist by viewModel.watchlist.collectAsState()

    val heroItems = remember(home.trending) {
        home.trending.filter { !it.backdrop_path.isNullOrBlank() }.take(6)
    }
    var heroIndex by remember { mutableIntStateOf(0) }

    LaunchedEffect(heroItems.size) {
        if (heroItems.size <= 1) return@LaunchedEffect
        while (true) {
            delay(6500L)
            heroIndex = (heroIndex + 1) % heroItems.size
        }
    }

    if (home.loading && heroItems.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = GrinchColors.AccentBright)
        }
        return
    }

    if (home.error != null && heroItems.isEmpty()) {
        Column(
            modifier = Modifier.fillMaxSize(),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text(home.error!!, color = GrinchColors.TextSecondary, fontSize = 14.sp)
            Spacer(Modifier.height(12.dp))
            Box(
                modifier = Modifier
                    .tvFocusable(shape = RoundedCornerShape(9.dp), onClick = { viewModel.loadHomeData() })
                    .background(GrinchColors.Accent, RoundedCornerShape(9.dp))
                    .padding(horizontal = 18.dp, vertical = 10.dp)
            ) {
                Text("Réessayer", color = GrinchColors.OnAccent, fontWeight = FontWeight.Bold)
            }
        }
        return
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp)
    ) {
        // Hero Banner Carousel
        if (heroItems.isNotEmpty()) {
            val safeIdx = heroIndex % heroItems.size
            val hero = heroItems[safeIdx]
            val heroType = hero.resolvedType()
            val inList = watchlist.any { it.type == heroType && it.id == hero.id }

            item {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(if (isWide) 390.dp else 330.dp)
                ) {
                    AsyncImage(
                        model = hero.backdropUrl("w1280") ?: hero.posterUrl("w500"),
                        contentDescription = hero.displayTitle,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(
                                Brush.horizontalGradient(
                                    colors = listOf(
                                        GrinchColors.Background.copy(alpha = 0.92f),
                                        GrinchColors.Background.copy(alpha = 0.55f),
                                        Color.Transparent
                                    )
                                )
                            )
                    )
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(
                                Brush.verticalGradient(
                                    colors = listOf(
                                        Color.Transparent,
                                        GrinchColors.Background.copy(alpha = 0.35f),
                                        GrinchColors.Background
                                    )
                                )
                            )
                    )

                    Column(
                        modifier = Modifier
                            .align(Alignment.BottomStart)
                            .fillMaxWidth(if (isWide) 0.65f else 0.96f)
                            .padding(horizontal = 20.dp, vertical = 22.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text(
                                text = when {
                                    hero.isLikelyAnime -> "ANIME"
                                    heroType == "tv" -> "SÉRIE"
                                    else -> "FILM"
                                },
                                color = GrinchColors.OnAccent,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.ExtraBold,
                                modifier = Modifier
                                    .background(GrinchColors.AccentBright, RoundedCornerShape(4.dp))
                                    .padding(horizontal = 7.dp, vertical = 2.dp)
                            )
                            if (hero.releaseYear.isNotEmpty()) {
                                Text(hero.releaseYear, color = GrinchColors.TextSecondary, fontSize = 12.sp)
                            }
                            if (hero.vote_average > 0.1) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                    Icon(Icons.Rounded.Star, contentDescription = null, tint = GrinchColors.Warning, modifier = Modifier.size(13.dp))
                                    Text(
                                        text = String.format(Locale.US, "%.1f", hero.vote_average),
                                        color = Color.White,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 12.sp
                                    )
                                }
                            }
                        }

                        Text(
                            text = hero.displayTitle,
                            style = if (isWide) MaterialTheme.typography.displaySmall else MaterialTheme.typography.headlineMedium,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )

                        if (hero.overview.isNotBlank()) {
                            Text(
                                text = hero.overview,
                                color = GrinchColors.TextSecondary,
                                fontSize = 13.sp,
                                lineHeight = 18.sp,
                                maxLines = if (isWide) 3 else 2,
                                overflow = TextOverflow.Ellipsis
                            )
                        }

                        Row(
                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(
                                modifier = Modifier
                                    .tvFocusable(shape = RoundedCornerShape(9.dp), onClick = {
                                        viewModel.playMedia(
                                            PlaybackTarget(
                                                id = hero.id,
                                                type = heroType,
                                                title = hero.displayTitle,
                                                posterPath = hero.poster_path,
                                                backdropPath = hero.backdrop_path,
                                                releaseYear = hero.releaseYear,
                                                isAnime = hero.isLikelyAnime
                                            )
                                        )
                                    })
                                    .background(GrinchColors.Accent, RoundedCornerShape(9.dp))
                                    .padding(horizontal = 16.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Icon(Icons.Rounded.PlayArrow, contentDescription = null, tint = GrinchColors.OnAccent, modifier = Modifier.size(20.dp))
                                Text("Regarder", color = GrinchColors.OnAccent, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                            }

                            Row(
                                modifier = Modifier
                                    .tvFocusable(
                                        shape = RoundedCornerShape(9.dp),
                                        unfocusedBorderColor = GrinchColors.BorderLight,
                                        onClick = { viewModel.openDetail(heroType, hero.id) }
                                    )
                                    .background(Color(0xB8151B15), RoundedCornerShape(9.dp))
                                    .padding(horizontal = 14.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Icon(Icons.Rounded.Info, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
                                Text("Plus d'infos", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                            }

                            Box(
                                modifier = Modifier
                                    .tvFocusable(
                                        shape = RoundedCornerShape(9.dp),
                                        unfocusedBorderColor = if (inList) GrinchColors.Accent else GrinchColors.BorderLight,
                                        onClick = {
                                            viewModel.toggleWatchlist(
                                                WatchlistItem(
                                                    id = hero.id,
                                                    type = heroType,
                                                    title = hero.displayTitle,
                                                    poster_path = hero.poster_path,
                                                    backdrop_path = hero.backdrop_path,
                                                    vote_average = hero.vote_average,
                                                    release_year = hero.releaseYear
                                                )
                                            )
                                        }
                                    )
                                    .background(Color(0xB8151B15), RoundedCornerShape(9.dp))
                                    .padding(10.dp)
                            ) {
                                Icon(
                                    if (inList) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                                    contentDescription = "Ma liste",
                                    tint = if (inList) GrinchColors.AccentBright else Color.White,
                                    modifier = Modifier.size(18.dp)
                                )
                            }

                            Row(
                                modifier = Modifier
                                    .tvFocusable(
                                        shape = RoundedCornerShape(9.dp),
                                        unfocusedBorderColor = GrinchColors.BorderLight,
                                        onClick = { viewModel.selectTab(AppTab.TV) }
                                    )
                                    .background(Color(0xB8151B15), RoundedCornerShape(9.dp))
                                    .padding(horizontal = 13.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Icon(Icons.Rounded.LiveTv, contentDescription = null, tint = GrinchColors.AccentBright, modifier = Modifier.size(17.dp))
                                Text("TV", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                            }
                        }
                    }

                    // Carousel dots
                    if (heroItems.size > 1) {
                        Row(
                            modifier = Modifier
                                .align(Alignment.BottomEnd)
                                .padding(horizontal = 20.dp, vertical = 18.dp),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            heroItems.indices.forEach { i ->
                                val active = i == safeIdx
                                Box(
                                    modifier = Modifier
                                        .tvFocusable(
                                            shape = CircleShape,
                                            focusedScale = 1.2f,
                                            onClick = { heroIndex = i }
                                        )
                                        .height(6.dp)
                                        .width(if (active) 20.dp else 6.dp)
                                        .clip(CircleShape)
                                        .background(if (active) GrinchColors.AccentBright else Color.White.copy(alpha = 0.35f))
                                )
                            }
                        }
                    }
                }
            }
        }

        // Reprendre la lecture
        if (history.isNotEmpty()) {
            item {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Text(
                        text = "Reprendre la lecture",
                        style = MaterialTheme.typography.titleLarge,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp)
                    )
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        items(history.take(12), key = { "${it.type}-${it.id}" }) { entry ->
                            val imgUrl = entry.backdrop_path?.let { "https://image.tmdb.org/t/p/w500$it" }
                                ?: entry.poster_path?.let { "https://image.tmdb.org/t/p/w342$it" }
                            Column(
                                modifier = Modifier
                                    .width(210.dp)
                                    .tvFocusable(
                                        shape = RoundedCornerShape(10.dp),
                                        focusedScale = 1.04f,
                                        unfocusedBorderColor = GrinchColors.Border,
                                        onClick = {
                                            viewModel.playMedia(
                                                PlaybackTarget(
                                                    id = entry.id,
                                                    type = entry.type,
                                                    title = entry.title,
                                                    posterPath = entry.poster_path,
                                                    backdropPath = entry.backdrop_path,
                                                    releaseYear = entry.release_year,
                                                    season = entry.season ?: 1,
                                                    episode = entry.episode ?: 1,
                                                    progressMinutes = entry.progressMinutes,
                                                    lang = entry.lang,
                                                    isAnime = entry.isAnime == true
                                                )
                                            )
                                        }
                                    )
                                    .background(GrinchColors.Surface, RoundedCornerShape(10.dp))
                            ) {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .aspectRatio(16f / 9f)
                                        .background(GrinchColors.SurfaceElevated)
                                ) {
                                    AsyncImage(
                                        model = imgUrl,
                                        contentDescription = entry.title,
                                        contentScale = ContentScale.Crop,
                                        modifier = Modifier.fillMaxSize()
                                    )
                                    Box(
                                        modifier = Modifier
                                            .align(Alignment.Center)
                                            .size(38.dp)
                                            .clip(CircleShape)
                                            .background(Color.Black.copy(alpha = 0.65f))
                                            .border(1.dp, GrinchColors.AccentBright, CircleShape),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Icon(Icons.Rounded.PlayArrow, contentDescription = null, tint = GrinchColors.AccentBright)
                                    }
                                }
                                Column(modifier = Modifier.padding(horizontal = 9.dp, vertical = 7.dp)) {
                                    Text(
                                        text = entry.title,
                                        color = GrinchColors.TextPrimary,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Text(
                                        text = entry.subtitle(),
                                        color = GrinchColors.AccentBright,
                                        fontSize = 10.sp,
                                        maxLines = 1
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        val cardW = if (isWide) 150.dp else 132.dp
        item {
            MediaCarouselRow(
                title = "Tendances de la semaine",
                items = home.trending,
                cardWidth = cardW,
                onSelect = { viewModel.openDetail(it.resolvedType(), it.id) }
            )
        }
        item {
            MediaCarouselRow(
                title = "Films populaires",
                items = home.popularMovies,
                cardWidth = cardW,
                onSeeAll = { viewModel.selectTab(AppTab.MOVIES) },
                onSelect = { viewModel.openDetail("movie", it.id) }
            )
        }
        item {
            MediaCarouselRow(
                title = "Au cinéma actuellement",
                items = home.nowPlayingMovies,
                cardWidth = cardW,
                onSeeAll = { viewModel.selectTab(AppTab.MOVIES) },
                onSelect = { viewModel.openDetail("movie", it.id) }
            )
        }
        item {
            MediaCarouselRow(
                title = "Séries populaires",
                items = home.popularSeries,
                cardWidth = cardW,
                onSeeAll = { viewModel.selectTab(AppTab.SERIES) },
                onSelect = { viewModel.openDetail("tv", it.id) }
            )
        }
        item {
            MediaCarouselRow(
                title = "Animés populaires",
                items = home.popularAnimes,
                cardWidth = cardW,
                onSeeAll = { viewModel.selectTab(AppTab.ANIMES) },
                onSelect = { viewModel.openDetail("tv", it.id) }
            )
        }
        item {
            MediaCarouselRow(
                title = "Films les mieux notés",
                items = home.topRatedMovies,
                cardWidth = cardW,
                onSeeAll = { viewModel.selectTab(AppTab.MOVIES) },
                onSelect = { viewModel.openDetail("movie", it.id) }
            )
        }
        item {
            MediaCarouselRow(
                title = "Séries les mieux notées",
                items = home.topRatedSeries,
                cardWidth = cardW,
                onSeeAll = { viewModel.selectTab(AppTab.SERIES) },
                onSelect = { viewModel.openDetail("tv", it.id) }
            )
        }
    }
}

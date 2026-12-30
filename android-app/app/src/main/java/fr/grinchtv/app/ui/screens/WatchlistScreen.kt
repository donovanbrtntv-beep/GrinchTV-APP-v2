package fr.grinchtv.app.ui.screens

import androidx.compose.foundation.background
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteSweep
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import fr.grinchtv.app.data.PlaybackTarget
import fr.grinchtv.app.ui.MainViewModel
import fr.grinchtv.app.ui.components.MediaPosterCard
import fr.grinchtv.app.ui.theme.GrinchColors
import fr.grinchtv.app.ui.theme.tvFocusable

@Composable
fun WatchlistScreen(
    viewModel: MainViewModel,
    isWide: Boolean
) {
    val watchlist by viewModel.watchlist.collectAsState()
    val history by viewModel.history.collectAsState()

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp)
    ) {
        // Watchlist Section
        item {
            Text(
                text = "Ma liste (${watchlist.size})",
                style = MaterialTheme.typography.headlineMedium
            )
        }

        if (watchlist.isEmpty()) {
            item {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(GrinchColors.Surface, RoundedCornerShape(12.dp))
                        .padding(28.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Icon(Icons.Rounded.BookmarkBorder, contentDescription = null, tint = GrinchColors.TextMuted, modifier = Modifier.size(38.dp))
                    Text("Votre liste est vide pour le moment.", color = GrinchColors.TextSecondary, fontSize = 14.sp)
                }
            }
        } else {
            val cols = if (isWide) 6 else 3
            val rows = watchlist.chunked(cols)
            items(rows.size) { rowIdx ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    rows[rowIdx].forEach { item ->
                        MediaPosterCard(
                            media = item.toTmdbMedia(),
                            width = null,
                            modifier = Modifier.weight(1f),
                            onClick = { viewModel.openDetail(item.type, item.id) }
                        )
                    }
                    repeat((cols - rows[rowIdx].size).coerceAtLeast(0)) {
                        Spacer(Modifier.weight(1f))
                    }
                }
            }
        }

        // History Section
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "Historique récent (${history.size})",
                    style = MaterialTheme.typography.titleLarge
                )
                if (history.isNotEmpty()) {
                    Row(
                        modifier = Modifier
                            .tvFocusable(
                                shape = RoundedCornerShape(8.dp),
                                unfocusedBorderColor = GrinchColors.BorderLight,
                                onClick = { viewModel.clearHistory() }
                            )
                            .background(GrinchColors.DangerSoft, RoundedCornerShape(8.dp))
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        Icon(Icons.Rounded.DeleteSweep, contentDescription = null, tint = GrinchColors.Danger, modifier = Modifier.size(16.dp))
                        Text("Tout effacer", color = GrinchColors.Danger, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }

        if (history.isEmpty()) {
            item {
                Text(
                    text = "Aucun titre regardé récemment.",
                    color = GrinchColors.TextSecondary,
                    fontSize = 13.sp
                )
            }
        } else {
            items(history, key = { "${it.type}-${it.id}" }) { entry ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .tvFocusable(
                            shape = RoundedCornerShape(10.dp),
                            focusedScale = 1.01f,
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
                        .padding(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    AsyncImage(
                        model = entry.poster_path?.let { "https://image.tmdb.org/t/p/w185$it" },
                        contentDescription = entry.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .width(48.dp)
                            .height(70.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .background(GrinchColors.SurfaceElevated)
                    )
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(
                            text = entry.title,
                            color = GrinchColors.TextPrimary,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 14.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = entry.subtitle(),
                            color = GrinchColors.AccentBright,
                            fontSize = 12.sp
                        )
                    }
                    Box(
                        modifier = Modifier
                            .background(GrinchColors.Accent, CircleShape)
                            .padding(7.dp)
                    ) {
                        Icon(Icons.Rounded.PlayArrow, contentDescription = "Reprendre", tint = GrinchColors.OnAccent, modifier = Modifier.size(18.dp))
                    }
                    Box(
                        modifier = Modifier
                            .tvFocusable(
                                shape = CircleShape,
                                onClick = { viewModel.removeFromHistory(entry.type, entry.id) }
                            )
                            .background(GrinchColors.SurfaceElevated, CircleShape)
                            .padding(7.dp)
                    ) {
                        Icon(Icons.Rounded.Close, contentDescription = "Retirer", tint = GrinchColors.TextSecondary, modifier = Modifier.size(16.dp))
                    }
                }
            }
        }
    }
}

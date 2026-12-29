package fr.grinchtv.app.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material.icons.rounded.Tv
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import fr.grinchtv.app.data.MediaItem
import fr.grinchtv.app.data.MediaStatus
import fr.grinchtv.app.data.MediaType
import fr.grinchtv.app.data.QualityPhase

@Composable
fun MediaPosterCard(
    item: MediaItem,
    status: MediaStatus?,
    onRequestStatus: (MediaItem) -> Unit,
    onClick: () -> Unit,
    cardWidth: Dp = 136.dp,
    modifier: Modifier = Modifier
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(if (focused) 1.05f else 1f, label = "card_scale")

    LaunchedEffect(item.type, item.id) {
        onRequestStatus(item)
    }

    Column(
        modifier = modifier
            .width(cardWidth)
            .scale(scale)
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(10.dp))
                .background(GrinchColors.Surface)
                .border(
                    BorderStroke(
                        width = if (focused) 2.5.dp else 1.dp,
                        color = if (focused) GrinchColors.GreenBright else GrinchColors.Border
                    ),
                    shape = RoundedCornerShape(10.dp)
                )
        ) {
            if (item.posterUrl != null) {
                AsyncImage(
                    model = item.posterUrl,
                    contentDescription = item.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            } else {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(10.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Icon(
                        imageVector = if (item.mediaType == MediaType.TV) Icons.Rounded.Tv else Icons.Rounded.Movie,
                        contentDescription = null,
                        tint = GrinchColors.Green.copy(alpha = 0.7f),
                        modifier = Modifier.size(32.dp)
                    )
                    Text(
                        text = item.title,
                        color = GrinchColors.TextSecondary,
                        fontSize = 11.sp,
                        maxLines = 2,
                        textAlign = TextAlign.Center,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(top = 8.dp)
                    )
                }
            }

            // Bandeau diagonal : 'Pas de source' ou date de sortie France / numérique
            if (status?.isUnavailable == true || status?.upcomingRibbon != null) {
                val isUnavail = status.isUnavailable
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .offset(x = 34.dp, y = 18.dp)
                        .width(126.dp)
                        .rotate(45f)
                        .background(if (isUnavail) GrinchColors.Red else Color(0xFF52D11B))
                        .padding(vertical = 3.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = if (isUnavail) "PAS DE SOURCE" else status.upcomingRibbon.orEmpty(),
                        color = if (isUnavail) Color.White else Color(0xFFE10600),
                        fontSize = if (isUnavail) 7.5.sp else 9.sp,
                        fontWeight = FontWeight.Black,
                        maxLines = 1
                    )
                }
            }

            // Badge discret qualité temps réel (CAM / HD / HD/CAM) quand une source existe
            val q = status?.quality
            if (status?.isUnavailable != true && status?.upcomingRibbon == null && q != null) {
                val show = q.phase == QualityPhase.CAM ||
                    q.phase == QualityPhase.MIXED ||
                    (q.phase == QualityPhase.HD && q.confirmed)
                if (show) {
                    val isHd = q.phase == QualityPhase.HD
                    val badgeText = when (q.phase) {
                        QualityPhase.HD -> "HD"
                        QualityPhase.MIXED -> "HD/CAM"
                        else -> "CAM"
                    }
                    Box(
                        modifier = Modifier
                            .align(Alignment.TopStart)
                            .padding(6.dp)
                            .clip(RoundedCornerShape(5.dp))
                            .background(if (isHd) Color(0xE610200D) else Color(0xE61D1A10))
                            .border(
                                1.dp,
                                if (isHd) GrinchColors.Green.copy(alpha = 0.65f) else GrinchColors.Amber.copy(alpha = 0.65f),
                                RoundedCornerShape(5.dp)
                            )
                            .padding(horizontal = 5.dp, vertical = 2.dp)
                    ) {
                        Text(
                            text = badgeText,
                            color = if (isHd) Color(0xFF8FD95D) else GrinchColors.AmberText,
                            fontSize = 9.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = item.title,
                color = if (focused) GrinchColors.GreenBright else GrinchColors.TextPrimary,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Text(
                    text = buildString {
                        append(if (item.isAnime) "Anime" else item.mediaType.labelFr)
                        if (item.year.isNotEmpty()) {
                            append(" · ")
                            append(item.year)
                        }
                    },
                    color = GrinchColors.TextSecondary,
                    fontSize = 10.sp,
                    maxLines = 1
                )
                if (item.voteAverage > 0.0) {
                    Icon(
                        imageVector = Icons.Rounded.Star,
                        contentDescription = null,
                        tint = GrinchColors.Amber,
                        modifier = Modifier.size(10.dp)
                    )
                    Text(
                        text = String.format(java.util.Locale.US, "%.1f", item.voteAverage),
                        color = GrinchColors.TextPrimary,
                        fontSize = 10.sp
                    )
                }
            }
        }
    }
}

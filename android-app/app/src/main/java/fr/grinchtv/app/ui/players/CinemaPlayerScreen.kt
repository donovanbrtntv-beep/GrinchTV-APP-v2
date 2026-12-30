package fr.grinchtv.app.ui.players

import android.annotation.SuppressLint
import android.graphics.Color as AndroidColor
import android.os.Message
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import fr.grinchtv.app.data.PlaybackTarget
import fr.grinchtv.app.data.PlayerSource
import fr.grinchtv.app.ui.MainViewModel
import fr.grinchtv.app.ui.theme.GrinchColors
import fr.grinchtv.app.ui.theme.tvFocusable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.ByteArrayInputStream

private val adBlockHosts = listOf(
    "popads", "popcash", "adsterra", "monetag", "propellerads", "hilltopads",
    "galaksion", "rollerads", "richads", "clickadu", "exoclick", "juicyads",
    "trafficjunky", "mgid", "outbrain", "taboola", "tsyndicate", "magsrv",
    "al5sm", "acscdn", "googletagmanager", "doubleclick", "googlesyndication",
    "pgo99", "autorepairworcester", "tawk.to"
)

private fun isAdUrl(url: String): Boolean {
    val lower = url.lowercase()
    return adBlockHosts.any { lower.contains(it) }
}

/**
 * Cinema player screen with:
 * - 100% NATIVE Compose auto-hiding top overlay (3.8s unconditionally on ALL devices including TV/Fire Stick)
 * - 4 selectable sources: HeiwaStream, BlinkFlux MP4, Moviez, Nyxora (via clean local ad-block proxy)
 * - Hardened WebView with popup/redirect/ad blocking + desktop UA for HeiwaStream anti-bot bypass
 * - Native wake/toggle trigger & D-pad Menu/OK signal support
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun CinemaPlayerScreen(
    target: PlaybackTarget,
    viewModel: MainViewModel,
    overlayToggleSignal: Int,
    onClose: () -> Unit
) {
    var activeSource by remember(target.id, target.season, target.episode) { mutableStateOf(PlayerSource.HEIWA) }
    var antiPopupEnabled by remember { mutableStateOf(true) }
    var overlayVisible by remember { mutableStateOf(true) }
    var interactionTick by remember { mutableIntStateOf(0) }
    val availability = remember(target.id, target.season, target.episode) { mutableStateMapOf<PlayerSource, Boolean>() }

    var webViewRef by remember { mutableStateOf<WebView?>(null) }

    // Check source availability in background
    LaunchedEffect(target.id, target.season, target.episode) {
        PlayerSource.entries.forEach { src ->
            launch {
                val ok = viewModel.checkPlayerAvailability(src, target)
                availability[src] = ok
            }
        }
    }

    // Periodically record watch time so user sees progress in History / Episodes
    LaunchedEffect(target.id, target.season, target.episode) {
        var elapsedMinutes = target.progressMinutes ?: 0
        while (true) {
            delay(60_000L)
            elapsedMinutes += 1
            viewModel.updatePlaybackProgress(
                target = target,
                minutesWatched = elapsedMinutes,
                durationMinutes = target.durationMinutes,
                ended = false
            )
        }
    }

    // Respond to TV remote OK / Menu toggle signal from MainActivity
    LaunchedEffect(overlayToggleSignal) {
        if (overlayToggleSignal > 0) {
            overlayVisible = !overlayVisible
            if (overlayVisible) interactionTick++
        }
    }

    // Unconditional auto-hide after 3.8s on ALL Android devices (Mobile, Tablet, TV, Fire Stick)
    LaunchedEffect(overlayVisible, interactionTick) {
        if (overlayVisible) {
            delay(3800L)
            overlayVisible = false
        }
    }

    val sourceUrl = remember(activeSource, target.id, target.season, target.episode, target.lang) {
        viewModel.buildCinemaSourceUrl(activeSource, target)
    }

    // Reload WebView cleanly whenever activeSource changes
    LaunchedEffect(sourceUrl) {
        webViewRef?.loadUrl(sourceUrl)
        overlayVisible = true
        interactionTick++
    }

    DisposableEffect(Unit) {
        onDispose {
            runCatching {
                webViewRef?.stopLoading()
                webViewRef?.loadUrl("about:blank")
                webViewRef?.destroy()
            }
            webViewRef = null
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
    ) {
        AndroidView(
            factory = { ctx ->
                WebView(ctx).apply {
                    setBackgroundColor(AndroidColor.BLACK)
                    keepScreenOn = true
                    isFocusable = true
                    isFocusableInTouchMode = true
                    layoutParams = FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                    settings.apply {
                        javaScriptEnabled = true
                        domStorageEnabled = true
                        mediaPlaybackRequiresUserGesture = false
                        setSupportMultipleWindows(false)
                        javaScriptCanOpenWindowsAutomatically = false
                        mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                        useWideViewPort = true
                        loadWithOverviewMode = true
                        allowFileAccess = false
                        allowContentAccess = false
                        // Desktop Chrome UA drastically reduces HeiwaStream anti-bot 30s countdowns
                        userAgentString = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                    }
                    CookieManager.getInstance().setAcceptCookie(true)
                    CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)

                    webChromeClient = object : WebChromeClient() {
                        override fun onCreateWindow(
                            view: WebView?,
                            isDialog: Boolean,
                            isUserGesture: Boolean,
                            resultMsg: Message?
                        ): Boolean = false // Hard-block all popups!
                    }

                    webViewClient = object : WebViewClient() {
                        override fun shouldInterceptRequest(
                            view: WebView?,
                            request: WebResourceRequest?
                        ): WebResourceResponse? {
                            val reqUrl = request?.url?.toString().orEmpty()
                            if (antiPopupEnabled && reqUrl.isNotEmpty() && isAdUrl(reqUrl)) {
                                return WebResourceResponse("text/plain", "UTF-8", ByteArrayInputStream(ByteArray(0)))
                            }
                            return super.shouldInterceptRequest(view, request)
                        }

                        override fun shouldOverrideUrlLoading(
                            view: WebView?,
                            request: WebResourceRequest?
                        ): Boolean {
                            val reqUrl = request?.url?.toString().orEmpty()
                            if (reqUrl.isEmpty()) return false
                            val lower = reqUrl.lowercase()
                            if (lower.startsWith("intent:") || lower.startsWith("market:") || lower.startsWith("tg:")) {
                                return true
                            }
                            if (antiPopupEnabled && isAdUrl(reqUrl)) {
                                return true
                            }
                            // Allow local proxy, embeds, and internal navigation
                            val host = request?.url?.host?.lowercase().orEmpty()
                            val allowed = host == "127.0.0.1" ||
                                host.contains("heiwa") ||
                                host.contains("blinkflux") ||
                                host.contains("moviez") ||
                                host.contains("nyxora") ||
                                host.contains("vidmoly") ||
                                host.contains("voe") ||
                                host.contains("uqload") ||
                                host.contains("dood") ||
                                host.contains("filemoon") ||
                                host.contains("streamwish") ||
                                host.contains("lulustream")
                            return if (antiPopupEnabled && request?.isForMainFrame == true && !allowed) true else false
                        }

                        override fun onPageFinished(view: WebView?, url: String?) {
                            super.onPageFinished(view, url)
                            if (antiPopupEnabled) {
                                view?.evaluateJavascript(
                                    "(function(){try{window.open=function(){return null;};window.alert=function(){};window.confirm=function(){return true;};}catch(e){}})();",
                                    null
                                )
                            }
                        }
                    }

                    webViewRef = this
                    loadUrl(sourceUrl)
                }
            },
            modifier = Modifier.fillMaxSize()
        )

        // When overlay is hidden, keep a slim transparent wake zone at the top so touch users can always bring it back
        if (!overlayVisible) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .fillMaxWidth()
                    .height(64.dp)
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null
                    ) {
                        overlayVisible = true
                        interactionTick++
                    }
            )
        }

        // 100% Native auto-hiding top control bar
        AnimatedVisibility(
            visible = overlayVisible,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.align(Alignment.TopCenter)
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(
                                Color.Black.copy(alpha = 0.88f),
                                Color.Black.copy(alpha = 0.52f),
                                Color.Transparent
                            )
                        )
                    )
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                // Retour
                Row(
                    modifier = Modifier
                        .tvFocusable(
                            shape = RoundedCornerShape(9.dp),
                            unfocusedBorderColor = GrinchColors.BorderLight,
                            onClick = onClose
                        )
                        .background(Color(0xD90E130E), RoundedCornerShape(9.dp))
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "Retour", tint = Color.White, modifier = Modifier.size(17.dp))
                    Text("Retour", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 12.sp)
                }

                // Anti-popup toggle
                Row(
                    modifier = Modifier
                        .tvFocusable(
                            shape = RoundedCornerShape(9.dp),
                            unfocusedBorderColor = if (antiPopupEnabled) GrinchColors.Accent else GrinchColors.BorderLight,
                            onClick = {
                                antiPopupEnabled = !antiPopupEnabled
                                interactionTick++
                            }
                        )
                        .background(
                            if (antiPopupEnabled) GrinchColors.AccentSoft else Color(0xD90E130E),
                            RoundedCornerShape(9.dp)
                        )
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(
                        Icons.Rounded.Shield,
                        contentDescription = "Anti-popup",
                        tint = if (antiPopupEnabled) GrinchColors.AccentBright else GrinchColors.TextMuted,
                        modifier = Modifier.size(16.dp)
                    )
                    Text(
                        "Anti-popup",
                        color = if (antiPopupEnabled) GrinchColors.AccentBright else GrinchColors.TextSecondary,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 12.sp
                    )
                }

                // 4 Source selector pills
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    PlayerSource.entries.forEach { src ->
                        val selected = src == activeSource
                        val isAvail = availability[src] == true
                        Row(
                            modifier = Modifier
                                .tvFocusable(
                                    shape = RoundedCornerShape(8.dp),
                                    focusedScale = 1.04f,
                                    unfocusedBorderColor = if (selected) GrinchColors.AccentBright else GrinchColors.BorderLight,
                                    onClick = {
                                        activeSource = src
                                        interactionTick++
                                    }
                                )
                                .background(
                                    if (selected) GrinchColors.Accent else Color(0xD90E130E),
                                    RoundedCornerShape(8.dp)
                                )
                                .padding(horizontal = 11.dp, vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            if (isAvail) {
                                Box(
                                    modifier = Modifier
                                        .size(7.dp)
                                        .clip(CircleShape)
                                        .background(if (selected) GrinchColors.OnAccent else GrinchColors.AccentBright)
                                )
                            }
                            Text(
                                text = src.label,
                                color = if (selected) GrinchColors.OnAccent else Color.White,
                                fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                                fontSize = 12.sp,
                                maxLines = 1
                            )
                        }
                    }
                }

                // Media Title (right side)
                Column(horizontalAlignment = Alignment.End) {
                    Text(
                        text = target.title,
                        color = Color.White,
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = if (target.type == "tv") "S${target.season} · E${target.episode}" else "Film${if (target.releaseYear.isNotBlank()) " · ${target.releaseYear}" else ""}",
                        color = GrinchColors.TextSecondary,
                        fontSize = 11.sp,
                        maxLines = 1
                    )
                }
            }
        }
    }
}

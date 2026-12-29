package fr.grinchtv.app

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Bundle
import android.os.Message
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import fr.grinchtv.app.data.GrinchRepository
import fr.grinchtv.app.data.LocalStore
import fr.grinchtv.app.data.MediaType
import fr.grinchtv.app.data.PlayerSource
import java.io.ByteArrayInputStream
import java.util.Locale

class PlayerActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private lateinit var repo: GrinchRepository
    private lateinit var store: LocalStore
    private lateinit var controlsBar: LinearLayout
    private var mediaType: MediaType = MediaType.MOVIE
    private var tmdbId: Int = 0
    private var season: Int = 1
    private var episode: Int = 1
    private var mediaTitle: String = ""
    private var currentSource: PlayerSource = PlayerSource.HEIWASTREAM
    private var customFullscreenView: View? = null
    private lateinit var rootContainer: FrameLayout

    private val adHosts = listOf(
        "doubleclick.net", "googlesyndication.com", "googleadservices.com",
        "popads.net", "popcash.net", "propellerads.com", "exoclick.com",
        "adsterra.com", "highrevenuegate.com", "profitablegatecpm.com",
        "topcreativeformat.com", "monetag.com", "alwingulla.com", "acscdn.com",
        "onclkds.com", "onclickalgo.com", "juicyads.com", "trafficjunky.com",
        "adnxs.com", "histats.com", "yandex.ru", "mc.yandex.ru", "bet365",
        "1xbet", "hilltopads.net", "clickadu.com", "richads.com", "mgid.com"
    )

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        hideSystemBars()

        store = LocalStore(this)
        repo = GrinchRepository(store)

        mediaType = if (intent.getStringExtra(EXTRA_TYPE) == "tv") MediaType.TV else MediaType.MOVIE
        tmdbId = intent.getIntExtra(EXTRA_ID, 0)
        season = intent.getIntExtra(EXTRA_SEASON, 1).coerceAtLeast(1)
        episode = intent.getIntExtra(EXTRA_EPISODE, 1).coerceAtLeast(1)
        mediaTitle = intent.getStringExtra(EXTRA_TITLE).orEmpty()
        currentSource = PlayerSource.fromId(
            intent.getStringExtra(EXTRA_SOURCE) ?: store.loadSettings().preferredSourceId
        )

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                useWideViewPort = true
                loadWithOverviewMode = true
                javaScriptCanOpenWindowsAutomatically = false
                setSupportMultipleWindows(true)
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                userAgentString =
                    "Mozilla/5.0 (Linux; Android 12; Fire TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
            }
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    val host = request?.url?.host?.lowercase(Locale.US).orEmpty()
                    if (adHosts.any { host == it || host.endsWith(".$it") || host.contains(it) }) {
                        return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
                    }
                    return super.shouldInterceptRequest(view, request)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val scheme = request?.url?.scheme?.lowercase(Locale.US).orEmpty()
                    // Bloque les redirections hors HTTP(S) (apps externes, stores, pubs intent://)
                    return scheme != "https" && scheme != "http"
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onCreateWindow(
                    view: WebView?,
                    isDialog: Boolean,
                    isUserGesture: Boolean,
                    resultMsg: Message?
                ): Boolean {
                    // Anti-popup strict (indispensable sur Fire Stick / Android TV)
                    return false
                }

                override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                    if (view == null) return
                    customFullscreenView?.let { rootContainer.removeView(it) }
                    customFullscreenView = view
                    controlsBar.visibility = View.GONE
                    rootContainer.addView(
                        view,
                        FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                        )
                    )
                }

                override fun onHideCustomView() {
                    customFullscreenView?.let { rootContainer.removeView(it) }
                    customFullscreenView = null
                    controlsBar.visibility = View.VISIBLE
                }
            }
        }

        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )

        controlsBar = buildOverlayControls()
        rootContainer.addView(
            controlsBar,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP
            )
        )

        setContentView(rootContainer)
        loadCurrentSource()
    }

    private fun buildOverlayControls(): LinearLayout {
        val dp = resources.displayMetrics.density
        val padH = (12 * dp).toInt()
        val padV = (8 * dp).toInt()

        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#B3050705"))
            setPadding(padH, padV, padH, padV)

            val backBtn = makeChipButton("← Retour") { finish() }
            addView(backBtn)

            val titleView = TextView(this@PlayerActivity).apply {
                text = if (mediaType == MediaType.TV) "$mediaTitle · S$season E$episode" else mediaTitle
                setTextColor(Color.parseColor("#F3F5F1"))
                textSize = 13f
                setPadding(padH, 0, padH, 0)
                maxLines = 1
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            }
            addView(titleView)

            PlayerSource.entries.forEach { src ->
                val btn = makeChipButton(src.label) {
                    currentSource = src
                    store.saveSettings(store.loadSettings().copy(preferredSourceId = src.id))
                    loadCurrentSource()
                }
                addView(btn)
            }
        }
    }

    private fun makeChipButton(label: String, onClick: () -> Unit): Button {
        val dp = resources.displayMetrics.density
        return Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 11f
            setTextColor(Color.parseColor("#F3F5F1"))
            setBackgroundColor(Color.parseColor("#CC141A14"))
            isFocusable = true
            val lp = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                (34 * dp).toInt()
            ).apply {
                marginStart = (6 * dp).toInt()
            }
            layoutParams = lp
            setOnClickListener { onClick() }
        }
    }

    private fun loadCurrentSource() {
        val url = repo.buildPlayerUrl(currentSource, mediaType, tmdbId, season, episode)
        webView.loadUrl(url)
    }

    private fun hideSystemBars() {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        )
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_MENU) {
            controlsBar.visibility = if (controlsBar.visibility == View.VISIBLE) View.GONE else View.VISIBLE
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onPause() {
        super.onPause()
        webView.onPause()
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        hideSystemBars()
    }

    override fun onDestroy() {
        webView.stopLoading()
        webView.loadUrl("about:blank")
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        const val EXTRA_TYPE = "type"
        const val EXTRA_ID = "id"
        const val EXTRA_SEASON = "season"
        const val EXTRA_EPISODE = "episode"
        const val EXTRA_TITLE = "title"
        const val EXTRA_SOURCE = "source"
    }
}

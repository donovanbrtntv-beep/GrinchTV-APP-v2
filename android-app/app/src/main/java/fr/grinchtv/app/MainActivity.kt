package fr.grinchtv.app

import android.annotation.SuppressLint
import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.ByteArrayInputStream
import java.io.File

class MainActivity : ComponentActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var fullscreenContainer: FrameLayout

    private lateinit var updater: AppUpdater
    private lateinit var server: LocalHttpServer

    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var isTvDevice: Boolean = false
    @Volatile
    private var playerImmersive: Boolean = false
    @Volatile
    private var liveTvOpen: Boolean = false
    @Volatile
    private var textInputFocused: Boolean = false
    @Volatile
    private var tvClassApplied: Boolean = false
    private var pendingApkFile: File? = null
    private var lastBackPressMs: Long = 0L

    private val adDomainRegex = Regex(
        "(?:pgo99\\.com|autorepairworcester\\.com|tawk\\.to|googletagmanager\\.com|doubleclick\\.net|googlesyndication\\.com|adsterra|popads|popcash|monetag|propellerads|hilltopads|galaksion|rollerads|richads|clickadu|exoclick|juicyads|trafficjunky|ero-advertising|revcontent|mgid|al5sm|acscdn|tsyndicate|magsrv|outbrain|taboola|fozekikikiminu|essencereferencetummy|plausible\\.io|blinkflux\\.lol/go)",
        RegexOption.IGNORE_CASE
    )

    inner class AndroidBridge {
        @JavascriptInterface
        fun isAndroid(): Boolean = true

        @JavascriptInterface
        fun isTv(): Boolean = isTvDevice

        @JavascriptInterface
        fun checkForUpdates() {
            updater.startCheck()
        }

        @JavascriptInterface
        fun setPlayerMode(active: Boolean) {
            runOnUiThread {
                updatePlayerImmersive(active)
            }
        }

        @JavascriptInterface
        fun setLiveTvOpen(open: Boolean) {
            liveTvOpen = open
        }

        @JavascriptInterface
        fun setTextInputFocused(focused: Boolean) {
            textInputFocused = focused
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val uiModeManager = getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
        isTvDevice = uiModeManager?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
            packageManager.hasSystemFeature("android.software.leanback") ||
            packageManager.hasSystemFeature("amazon.hardware.fire_tv")

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        window.statusBarColor = Color.parseColor("#070907")
        window.navigationBarColor = Color.parseColor("#070907")
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        updater = AppUpdater(applicationContext) { apkFile ->
            runOnUiThread { promptApkInstall(apkFile) }
        }
        server = LocalHttpServer(applicationContext, updater)
        updater.startCheck()

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#070907"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#070907"))
            isFocusable = true
            isFocusableInTouchMode = true
            overScrollMode = View.OVER_SCROLL_NEVER
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        fullscreenContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        rootContainer.addView(webView)
        rootContainer.addView(fullscreenContainer)
        setContentView(rootContainer)

        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
            view.setPadding(0, 0, 0, 0)
            insets
        }

        if (isTvDevice) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        applySystemBars(fullscreen = true)

        configureWebView()
        registerBackHandler()

        webView.loadUrl("${server.baseUrl}/")
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(webView, true)
        }

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            allowFileAccess = false
            allowContentAccess = true
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = false
            textZoom = 100
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = if (isTvDevice) {
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            } else {
                "Mozilla/5.0 (Linux; Android ${Build.VERSION.RELEASE}; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
            }
        }

        webView.addJavascriptInterface(AndroidBridge(), "GrinchAndroid")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val urlStr = request.url.toString()
                val host = request.url.host?.lowercase().orEmpty()
                if (host == "127.0.0.1" || host == "localhost") {
                    return null
                }
                if (adDomainRegex.containsMatchIn(urlStr)) {
                    return WebResourceResponse(
                        "text/plain",
                        "utf-8",
                        200,
                        "OK",
                        mapOf("Cache-Control" to "no-store"),
                        ByteArrayInputStream(ByteArray(0))
                    )
                }
                return null
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val uri = request.url
                val scheme = uri.scheme?.lowercase().orEmpty()
                if (scheme != "http" && scheme != "https") {
                    return true
                }
                val urlStr = uri.toString()
                if (adDomainRegex.containsMatchIn(urlStr)) {
                    return true
                }
                if (request.isForMainFrame) {
                    // Never allow external redirects to hijack the main app container
                    val isLocal = uri.host == "127.0.0.1" && uri.port == server.port
                    return !isLocal
                }
                return false
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                if (url != null && url.startsWith(server.baseUrl)) {
                    injectAndroidEnhancements(view)
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: android.os.Message?
            ): Boolean {
                // Strictly block popup windows / target=_blank tabs from player embeds
                return false
            }

            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) return
                if (customView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                fullscreenContainer.removeAllViews()
                fullscreenContainer.addView(
                    view,
                    FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                )
                fullscreenContainer.setPadding(0, 0, 0, 0)
                fullscreenContainer.visibility = View.VISIBLE
                webView.setPadding(0, 0, 0, 0)
                webView.visibility = View.GONE
                applySystemBars(fullscreen = true)
            }

            override fun onHideCustomView() {
                exitCustomFullscreen()
            }
        }
    }

    private fun injectAndroidEnhancements(view: WebView) {
        val tvFlag = if (isTvDevice || tvClassApplied) "true" else "false"
        if (isTvDevice) tvClassApplied = true
        val js = """
            (function() {
              if (window.__grinchtv_android_init) return;
              window.__grinchtv_android_init = true;
              var enableTvHighlight = function() {
                if (!document.documentElement.classList.contains('is-tv')) {
                  document.documentElement.classList.add('is-tv');
                }
              };
              if ($tvFlag) {
                enableTvHighlight();
              }
              if (window.location.href.indexOf('heiwastream') !== -1) {
                setInterval(function() {
                  var allEls = document.querySelectorAll('div, span, p, button, a');
                  for (var i = 0; i < allEls.length; i++) {
                    var el = allEls[i];
                    var text = el.innerText || el.textContent || '';
                    if (text.indexOf('30 seconde') !== -1 || text.indexOf('patienter') !== -1 || text.indexOf('secondes') !== -1) {
                      if (el.tagName === 'BUTTON' || el.tagName === 'A' || el.onclick) {
                        try { el.click(); } catch(e) {}
                      }
                      var box = el.closest('.modal, .overlay, .popup, [class*="wait"], [class*="timer"]');
                      if (box && box !== document.body && box !== document.documentElement) {
                        box.style.display = 'none';
                      }
                    }
                  }
                }, 1000);
              }
              document.addEventListener('focusin', function(ev) {
                var t = ev.target;
                var tag = t && t.tagName ? t.tagName.toUpperCase() : '';
                var isInput = tag === 'INPUT' || tag === 'TEXTAREA' || (t && t.isContentEditable);
                if (window.GrinchAndroid && typeof window.GrinchAndroid.setTextInputFocused === 'function') {
                  window.GrinchAndroid.setTextInputFocused(Boolean(isInput));
                }
                if (document.documentElement.classList.contains('is-tv') && t && typeof t.scrollIntoView === 'function') {
                  try {
                    t.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
                  } catch (e) {
                    t.scrollIntoView(false);
                  }
                }
              }, true);
              document.addEventListener('focusout', function() {
                setTimeout(function() {
                  var a = document.activeElement;
                  var tag = a && a.tagName ? a.tagName.toUpperCase() : '';
                  var isInput = tag === 'INPUT' || tag === 'TEXTAREA' || (a && a.isContentEditable);
                  if (window.GrinchAndroid && typeof window.GrinchAndroid.setTextInputFocused === 'function') {
                    window.GrinchAndroid.setTextInputFocused(Boolean(isInput));
                  }
                }, 0);
              }, true);
            })();
        """.trimIndent()
        view.evaluateJavascript(js, null)
    }

    private fun updatePlayerImmersive(active: Boolean) {
        playerImmersive = active
        if (!isTvDevice) {
            requestedOrientation = if (active) {
                ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            } else {
                ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
        }
        applySystemBars(fullscreen = true)
    }

    private fun exitCustomFullscreen() {
        val view = customView ?: return
        fullscreenContainer.removeView(view)
        fullscreenContainer.visibility = View.GONE
        webView.visibility = View.VISIBLE
        customView = null
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
        applySystemBars(fullscreen = true)
    }

    @Suppress("DEPRECATION")
    private fun applySystemBars(fullscreen: Boolean) {
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        if (fullscreen) {
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
            window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
            window.decorView.systemUiVisibility = (
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_FULLSCREEN
                )
            webView.setPadding(0, 0, 0, 0)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
            controller.show(WindowInsetsCompat.Type.systemBars())
            window.decorView.systemUiVisibility = (
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                )
        }
        ViewCompat.requestApplyInsets(webView)
    }

    private fun registerBackHandler() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (customView != null) {
                    exitCustomFullscreen()
                    return
                }
                val js = """
                    (function() {
                      var hasOverlay = !!document.querySelector('[role="dialog"], .grinch-intro-veil, nav[aria-label="Navigation mobile"]');
                      if (hasOverlay) {
                        var ev = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true });
                        var target = document.activeElement || document.body || document;
                        target.dispatchEvent(ev);
                        return 'closed';
                      }
                      return 'none';
                    })();
                """.trimIndent()
                webView.evaluateJavascript(js) { result ->
                    if (result != null && result.contains("closed")) {
                        return@evaluateJavascript
                    }
                    if (webView.canGoBack()) {
                        webView.goBack()
                        return@evaluateJavascript
                    }
                    val now = System.currentTimeMillis()
                    if (now - lastBackPressMs < 2200L) {
                        finish()
                    } else {
                        lastBackPressMs = now
                        Toast.makeText(
                            this@MainActivity,
                            "Appuyez encore une fois sur Retour pour quitter GrinchTV",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            }
        })
    }

    private fun dispatchLiveTvZap(delta: Int) {
        val js = "window.dispatchEvent(new CustomEvent('grinchtv:channel-zap', { detail: { delta: $delta } }));"
        webView.evaluateJavascript(js, null)
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        val isDpad = code == KeyEvent.KEYCODE_DPAD_UP ||
            code == KeyEvent.KEYCODE_DPAD_DOWN ||
            code == KeyEvent.KEYCODE_DPAD_LEFT ||
            code == KeyEvent.KEYCODE_DPAD_RIGHT ||
            code == KeyEvent.KEYCODE_DPAD_CENTER

        if (event.action == KeyEvent.ACTION_DOWN) {
            if (isDpad && !tvClassApplied) {
                tvClassApplied = true
                webView.evaluateJavascript("document.documentElement.classList.add('is-tv');", null)
            }
            if ((code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER) &&
                !webView.hasFocus() && customView == null
            ) {
                webView.requestFocus()
            }
            if (liveTvOpen && customView == null) {
                when (code) {
                    KeyEvent.KEYCODE_CHANNEL_UP,
                    KeyEvent.KEYCODE_PAGE_UP,
                    KeyEvent.KEYCODE_MEDIA_NEXT -> {
                        dispatchLiveTvZap(1)
                        return true
                    }
                    KeyEvent.KEYCODE_CHANNEL_DOWN,
                    KeyEvent.KEYCODE_PAGE_DOWN,
                    KeyEvent.KEYCODE_MEDIA_PREVIOUS -> {
                        dispatchLiveTvZap(-1)
                        return true
                    }
                    KeyEvent.KEYCODE_PLUS,
                    KeyEvent.KEYCODE_NUMPAD_ADD -> {
                        if (!textInputFocused) {
                            dispatchLiveTvZap(1)
                            return true
                        }
                    }
                    KeyEvent.KEYCODE_MINUS,
                    KeyEvent.KEYCODE_NUMPAD_SUBTRACT -> {
                        if (!textInputFocused) {
                            dispatchLiveTvZap(-1)
                            return true
                        }
                    }
                }
            }
        } else if (event.action == KeyEvent.ACTION_UP && liveTvOpen && customView == null) {
            when (code) {
                KeyEvent.KEYCODE_CHANNEL_UP,
                KeyEvent.KEYCODE_CHANNEL_DOWN,
                KeyEvent.KEYCODE_PAGE_UP,
                KeyEvent.KEYCODE_PAGE_DOWN,
                KeyEvent.KEYCODE_MEDIA_NEXT,
                KeyEvent.KEYCODE_MEDIA_PREVIOUS -> return true
                KeyEvent.KEYCODE_PLUS,
                KeyEvent.KEYCODE_NUMPAD_ADD,
                KeyEvent.KEYCODE_MINUS,
                KeyEvent.KEYCODE_NUMPAD_SUBTRACT -> {
                    if (!textInputFocused) return true
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun promptApkInstall(apkFile: File) {
        if (!apkFile.exists()) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            pendingApkFile = apkFile
            Toast.makeText(
                this,
                "Autorisez GrinchTV à installer la mise à jour, puis revenez en arrière.",
                Toast.LENGTH_LONG
            ).show()
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:$packageName")
            )
            runCatching { startActivity(intent) }
            return
        }
        pendingApkFile = null
        val uri = FileProvider.getUriForFile(this, "${packageName}.fileprovider", apkFile)
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching { startActivity(installIntent) }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            applySystemBars(fullscreen = true)
        }
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        applySystemBars(fullscreen = true)
        val pending = pendingApkFile
        if (pending != null &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls())
        ) {
            promptApkInstall(pending)
        }
    }

    override fun onPause() {
        webView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        exitCustomFullscreen()
        runCatching { server.stop() }
        runCatching { webView.destroy() }
        super.onDestroy()
    }
}

package online.jannawebsite.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import online.jannawebsite.app.alarm.Alarms
import online.jannawebsite.app.media.LocalMediaServer
import online.jannawebsite.app.media.VideoStore
import org.json.JSONArray
import org.json.JSONObject
import java.lang.ref.WeakReference
import kotlin.concurrent.thread

/**
 * The whole app is the live website in a WebView — so website changes reach
 * her with no new APK. The native parts only add what a browser can't do:
 * videos stored as real files (played via LocalMediaServer), alarms that ring with the
 * app closed (Alarms), and the device cookie kept by the app itself (P7).
 */
class MainActivity : Activity() {

    companion object {
        const val EXTRA_ALARM = "alarm"
        private const val REQ_FILES = 10
        private const val REQ_MIC = 11
        private const val REQ_NOTIF = 12
        private const val OFFLINE_PAGE = "file:///android_asset/offline.html"

        private var current: WeakReference<MainActivity>? = null
        private val main = Handler(Looper.getMainLooper())

        /** An alarm started ringing on this phone: show the website's takeover for it, if the app is open. */
        fun deliverAlarm(payload: JSONObject) {
            main.post { current?.get()?.js("window.__jannaNativeAlarm&&window.__jannaNativeAlarm($payload)") }
        }

        fun stopAlarmInPage(id: String) {
            main.post { current?.get()?.js("window.__jannaNativeAlarmStop&&window.__jannaNativeAlarmStop(${JSONObject.quote(id)})") }
        }
    }

    private lateinit var web: WebView
    private lateinit var root: FrameLayout
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingMic: PermissionRequest? = null
    private var customView: View? = null
    private var customCallback: WebChromeClient.CustomViewCallback? = null
    private var lastUrl: String = Net.origin + "/"
    private var lastSync = 0L
    private var resumed = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = WeakReference(this)
        root = FrameLayout(this)
        web = WebView(this)
        web.setBackgroundColor(Color.parseColor("#E9E3D2"))
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)

        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false // the alarm must sound without a tap first
            allowFileAccess = false
            allowContentAccess = true
            setSupportMultipleWindows(false)
            userAgentString = "$userAgentString JannaApp/1"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        web.addJavascriptInterface(Bridge(), "JannaAndroid")
        web.webViewClient = Client()
        web.webChromeClient = Chrome()
        web.setDownloadListener { url, ua, disposition, mime, _ -> download(url, ua, disposition, mime) }

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIF)
        }

        handleAlarmIntent(intent)
        if (savedInstanceState != null) web.restoreState(savedInstanceState)
        else web.loadUrl(startUrl(intent) ?: (Net.origin + "/"))
        backgroundSync()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleAlarmIntent(intent)
        startUrl(intent)?.let { web.loadUrl(it) }
    }

    /** A link to her site (the setup link, a reminder heads-up) opens here; anything else is ignored. */
    private fun startUrl(intent: Intent?): String? {
        val data = intent?.data ?: return null
        return if (isOurs(data)) data.toString() else null
    }

    private fun isOurs(uri: Uri): Boolean {
        val o = Uri.parse(Net.origin)
        return uri.scheme == o.scheme && uri.host == o.host && uri.port == o.port
    }

    /** Launched by a ringing alarm: show over the lock screen and turn the screen on. */
    private fun handleAlarmIntent(intent: Intent?) {
        if (intent?.getStringExtra(EXTRA_ALARM) == null) return
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
    }

    private fun clearAlarmWindow() {
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(false)
            setTurnScreenOn(false)
        } else {
            @Suppress("DEPRECATION")
            window.clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
    }

    override fun onResume() {
        super.onResume()
        current = WeakReference(this)
        resumed = true
        web.onResume()
        backgroundSync()
        Updater.continueInstall(this) // back from allowing installs
    }

    override fun onPause() {
        resumed = false
        web.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        // Not watching anything any more: let the stored-video downloads run.
        VideoStore.currentId = null
        // Left the app with an alarm unanswered: let the notification ring for it again.
        if (Alarms.ringing(this).length() > 0) Alarms.reannounce(this)
        else clearAlarmWindow()
    }

    override fun onDestroy() {
        if (current?.get() === this) current = null
        web.destroy()
        super.onDestroy()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    @Deprecated("Still the simplest way to handle Back on every Android version")
    override fun onBackPressed() {
        when {
            customView != null -> customCallback?.onCustomViewHidden()
            web.canGoBack() -> web.goBack()
            else -> @Suppress("DEPRECATION") super.onBackPressed()
        }
    }

    private fun js(code: String) {
        web.evaluateJavascript(code, null)
    }

    /** Reminders + offline-video upkeep, at most once a minute while she uses the app. */
    private fun backgroundSync() {
        val now = System.currentTimeMillis()
        if (now - lastSync < 60_000) return
        lastSync = now
        val ctx = applicationContext
        thread {
            Alarms.sync(ctx)
            VideoStore.refreshPolicy(ctx)
            VideoStore.evict(ctx)
            VideoStore.resumeAll(ctx)
            VideoStore.report(ctx)
        }
    }

    /* ------------------------------ the page's side ------------------------------ */

    /** window.JannaAndroid — see web/src/shared/nativeApp.ts. */
    inner class Bridge {
        @JavascriptInterface fun version(): Int = 1

        @JavascriptInterface fun notePlayed(id: String) {
            val ctx = applicationContext
            thread { VideoStore.notePlayed(ctx, id) }
        }

        @JavascriptInterface fun noteClosed(id: String) = VideoStore.noteClosed(id)

        @JavascriptInterface fun remindersChanged() {
            val ctx = applicationContext
            thread { Alarms.sync(ctx) }
        }

        /** Alarms the phone itself is ringing (offline included), for the takeover. */
        @JavascriptInterface fun ringingAlarms(): String = Alarms.ringing(applicationContext).toString()

        /** The takeover is visible for these ids: it plays its own sound, so the notification goes quiet. */
        @JavascriptInterface fun alarmsShown(idsJson: String) {
            if (!resumed) return
            val arr = try { JSONArray(idsJson) } catch (_: Exception) { return }
            Alarms.shownInPage(applicationContext, (0 until arr.length()).map { arr.getString(it) })
        }

        /**
         * She answered in the takeover ('dismiss' / 'snooze'), or it was answered
         * elsewhere ('stopped'). [failed]: the page couldn't reach the server, so
         * the app sends it once there's signal.
         */
        @JavascriptInterface fun alarmHandled(id: String, action: String, failed: Boolean) {
            val ctx = applicationContext
            thread {
                if (action == "stopped") Alarms.stopLocal(ctx, id)
                else Alarms.handle(ctx, id, action, send = failed)
            }
        }

        @JavascriptInterface fun keepScreenOn(on: Boolean) {
            main.post { web.keepScreenOn = on }
        }

        /** The video is saved in full on the phone (for the dev playback log). */
        @JavascriptInterface fun isSaved(id: String): Boolean = VideoStore.completeFile(applicationContext, id) != null

        /** Where the player should load a saved video from (the phone's own server), or "" if it isn't saved. */
        @JavascriptInterface fun localUrl(id: String): String = LocalMediaServer.urlFor(applicationContext, id) ?: ""

        /** Android's own share sheet for plain text: a WebView has no navigator.share. */
        @JavascriptInterface fun share(text: String) = runOnUiThread {
            val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
            try { startActivity(Intent.createChooser(send, null)) } catch (_: Exception) { /* nothing to share with, or text too large for an intent */ }
        }

        /** This APK's versionCode — the page compares it with /app.version. */
        @JavascriptInterface fun appVersion(): Int = BuildConfig.VERSION_CODE

        /** «Обновить приложение» tapped: download /app.apk and open the installer. */
        @JavascriptInterface fun installUpdate() {
            main.post {
                js("window.__jannaUpdateState&&window.__jannaUpdateState('downloading')")
                Updater.start(this@MainActivity) { state ->
                    js("window.__jannaUpdateState&&window.__jannaUpdateState(" + JSONObject.quote(state) + ")")
                }
            }
        }

        @JavascriptInterface fun retry() {
            main.post { web.loadUrl(lastUrl) }
        }
    }

    /* ------------------------------ WebView plumbing ------------------------------ */

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            if (isOurs(uri)) return false
            if (uri.scheme == "file") return false
            // WhatsApp, mail, anything else: hand it to the phone, as Chrome would.
            try {
                val intent = if (uri.scheme == "intent") Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
                else Intent(Intent.ACTION_VIEW, uri)
                intent.addCategory(Intent.CATEGORY_BROWSABLE)
                intent.component = null
                intent.selector = null
                startActivity(intent)
            } catch (_: ActivityNotFoundException) {
            } catch (_: Exception) {
            }
            return true
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (url.startsWith(Net.origin)) {
                lastUrl = url
                Net.rememberCookie(applicationContext)
                CookieManager.getInstance().flush()
                if (url.contains("/setup/")) lastSync = 0
                backgroundSync()
            }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            // Only when the page itself can't load (first ever open with no signal —
            // after that the site's service worker serves it offline).
            if (request.isForMainFrame && request.url.toString().startsWith(Net.origin)) {
                lastUrl = request.url.toString()
                view.loadUrl(OFFLINE_PAGE)
            }
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            val intent = params.createIntent()
            if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            return try {
                startActivityForResult(intent, REQ_FILES)
                true
            } catch (_: ActivityNotFoundException) {
                fileCallback = null
                false
            }
        }

        override fun onPermissionRequest(request: PermissionRequest) {
            main.post {
                if (!request.origin.toString().startsWith(Net.origin)) { request.deny(); return@post }
                val wantsMic = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                if (!wantsMic) { request.deny(); return@post }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                } else {
                    pendingMic = request
                    requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_MIC)
                }
            }
        }

        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (customView != null) { callback.onCustomViewHidden(); return }
            customView = view
            customCallback = callback
            root.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            web.visibility = View.GONE
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY)
        }

        override fun onHideCustomView() {
            customView?.let { root.removeView(it) }
            customView = null
            customCallback = null
            web.visibility = View.VISIBLE
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
        }

        /** No grey "play" placeholder over videos before they load — same look as Chrome. */
        override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
    }

    @Deprecated("Fine for a single file picker")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != REQ_FILES) {
            @Suppress("DEPRECATION") super.onActivityResult(requestCode, resultCode, data)
            return
        }
        val cb = fileCallback ?: return
        fileCallback = null
        if (resultCode != RESULT_OK || data == null) { cb.onReceiveValue(null); return }
        val clip = data.clipData
        val uris = if (clip != null && clip.itemCount > 0) Array(clip.itemCount) { clip.getItemAt(it).uri }
        else WebChromeClient.FileChooserParams.parseResult(resultCode, data) ?: data.data?.let { arrayOf(it) }
        cb.onReceiveValue(uris)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        if (requestCode == REQ_MIC) {
            val req = pendingMic ?: return
            pendingMic = null
            if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) req.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
            else req.deny()
        }
    }

    /** The admin-only «Скачать»: a normal download to the phone's Downloads, with her cookie. */
    private fun download(url: String, ua: String, disposition: String?, mime: String?) {
        try {
            val name = URLUtil.guessFileName(url, disposition, mime)
            val req = DownloadManager.Request(Uri.parse(url))
                .addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url) ?: "")
                .addRequestHeader("User-Agent", ua)
                .setMimeType(mime)
                .setTitle(name)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            getSystemService(DownloadManager::class.java).enqueue(req)
        } catch (_: Exception) { }
    }
}

package online.jannawebsite.app

import android.content.Context
import android.webkit.CookieManager
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * Plain HTTP to her server from native code (workers, alarm buttons), carrying
 * the same device cookie the WebView got from the setup link (P7).
 */
object Net {
    val origin: String = BuildConfig.ORIGIN
    private const val PREFS = "net"
    private const val KEY_COOKIE = "cookie"

    /** Called by the WebView after each page load: remembers the device cookie for background work. */
    fun rememberCookie(ctx: Context) {
        val c = CookieManager.getInstance().getCookie(origin) ?: return
        if (c.isNotBlank()) ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_COOKIE, c).apply()
    }

    fun cookie(ctx: Context): String? = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_COOKIE, null)

    fun open(ctx: Context, path: String, method: String = "GET", headers: Map<String, String> = emptyMap()): HttpURLConnection {
        val conn = URL(origin + path).openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = 15_000
        conn.readTimeout = 30_000
        conn.instanceFollowRedirects = false
        cookie(ctx)?.let { conn.setRequestProperty("Cookie", it) }
        conn.setRequestProperty("X-Janna-App", "1")
        for ((k, v) in headers) conn.setRequestProperty(k, v)
        return conn
    }

    class HttpError(val code: Int) : IOException("HTTP $code")

    fun getJson(ctx: Context, path: String): JSONObject {
        val conn = open(ctx, path)
        try {
            val code = conn.responseCode
            if (code != 200) throw HttpError(code)
            return JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
        } finally {
            conn.disconnect()
        }
    }

    /** Returns the status code; throws IOException when the server can't be reached. */
    fun post(ctx: Context, path: String, json: JSONObject? = null): Int {
        val conn = open(ctx, path, "POST", mapOf("Content-Type" to "application/json"))
        try {
            conn.doOutput = true
            conn.outputStream.use { it.write((json?.toString() ?: "{}").toByteArray()) }
            val code = conn.responseCode
            try { (if (code < 400) conn.inputStream else conn.errorStream)?.close() } catch (_: IOException) {}
            return code
        } finally {
            conn.disconnect()
        }
    }
}

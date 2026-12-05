package online.jannawebsite.app.media

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import online.jannawebsite.app.Net
import java.io.File
import java.io.FileInputStream
import java.io.FilterInputStream
import java.io.InputStream

/**
 * Answers the player's requests for /api/media/<id> from the phone when the
 * whole video is stored there — with or without signal. Anything else
 * (not stored, still downloading) goes to the network exactly as on the
 * website. Called both for the page and for its service worker.
 */
object MediaInterceptor {
    private val host = Uri.parse(Net.origin).host
    private val mediaPath = Regex("^/api/media/([^/]+)$")
    private val rangeRe = Regex("^bytes=(\\d*)-(\\d*)$")

    fun intercept(ctx: Context, req: WebResourceRequest): WebResourceResponse? {
        if (req.method != "GET") return null
        val url = req.url
        if (url.scheme != "https" && url.scheme != "http") return null
        if (url.host != host) return null
        val m = mediaPath.find(url.path ?: return null) ?: return null
        val id = Uri.decode(m.groupValues[1])
        val (file, meta) = VideoStore.completeFile(ctx, id) ?: return null
        return try { serve(file, meta, rangeHeader(req)) } catch (_: Exception) { null }
    }

    private fun rangeHeader(req: WebResourceRequest): String? =
        req.requestHeaders.entries.firstOrNull { it.key.equals("Range", ignoreCase = true) }?.value

    private fun serve(file: File, meta: VideoStore.Meta, range: String?): WebResourceResponse {
        val size = meta.size
        val headers = mutableMapOf(
            "Accept-Ranges" to "bytes",
            "Cache-Control" to "no-store",
            "Access-Control-Allow-Origin" to Net.origin,
        )
        val r = range?.let { rangeRe.find(it.trim()) }
        if (r == null) {
            headers["Content-Length"] = size.toString()
            return WebResourceResponse(meta.type, null, 200, "OK", headers, FileInputStream(file))
        }
        val (a, b) = r.destructured
        var start: Long
        var end: Long
        if (a.isEmpty()) { // suffix range: the last N bytes
            val n = b.toLongOrNull() ?: 0
            start = maxOf(0, size - n); end = size - 1
        } else {
            start = a.toLong()
            end = if (b.isEmpty()) size - 1 else minOf(b.toLong(), size - 1)
        }
        if (start >= size || start > end) {
            headers["Content-Range"] = "bytes */$size"
            return WebResourceResponse(meta.type, null, 416, "Range Not Satisfiable", headers, "".byteInputStream())
        }
        val length = end - start + 1
        headers["Content-Range"] = "bytes $start-$end/$size"
        headers["Content-Length"] = length.toString()
        val input = FileInputStream(file)
        input.channel.position(start)
        return WebResourceResponse(meta.type, null, 206, "Partial Content", headers, Limited(input, length))
    }

    private class Limited(input: InputStream, private var left: Long) : FilterInputStream(input) {
        override fun read(): Int {
            if (left <= 0) return -1
            val c = super.read()
            if (c >= 0) left--
            return c
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (left <= 0) return -1
            val n = super.read(b, off, minOf(len.toLong(), left).toInt())
            if (n > 0) left -= n
            return n
        }

        override fun available(): Int = minOf(super.available().toLong(), left).toInt()
        override fun skip(n: Long): Long {
            val s = super.skip(minOf(n, left)); left -= s; return s
        }
    }
}

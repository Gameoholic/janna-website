package online.jannawebsite.app.media

import android.content.Context
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.io.RandomAccessFile
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.security.SecureRandom
import kotlin.concurrent.thread

/**
 * Plays the videos saved on the phone: a tiny HTTP server on 127.0.0.1 that
 * answers the player exactly like the real server does (Range → 206).
 *
 * Why not shouldInterceptRequest: WebView applies a request's Range to an
 * intercepted response a second time (it skips that many bytes of the stream
 * it was handed), so every seek or resume got the wrong bytes, the decoder
 * failed and the player kept reloading: her «saved videos stutter». Proven on
 * the emulator: a mid-file Range read through the interceptor failed outright,
 * and playback died at the first seek with DEMUXER_ERROR_BITSTREAM_CONVERSION_FAILED.
 *
 * Only this app can use it: it listens on loopback only and every URL carries
 * a random per-run key.
 */
object LocalMediaServer {
    private val key: String = ByteArray(18).also { SecureRandom().nextBytes(it) }
        .joinToString("") { "%02x".format(it) }
    @Volatile private var socket: ServerSocket? = null
    private val rangeRe = Regex("^bytes=(\\d*)-(\\d*)$")

    /** The loopback URL for a fully saved video, or null (not saved, or the server can't start). */
    fun urlFor(ctx: Context, id: String): String? {
        if (!VideoStore.validId(id)) return null
        VideoStore.completeFile(ctx, id) ?: return null
        val port = start(ctx.applicationContext) ?: return null
        return "http://127.0.0.1:$port/v/$key/$id"
    }

    @Synchronized private fun start(ctx: Context): Int? {
        socket?.let { if (!it.isClosed) return it.localPort }
        return try {
            val s = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
            socket = s
            thread(name = "media-server", isDaemon = true) {
                while (!s.isClosed) {
                    val c = try { s.accept() } catch (_: Exception) { break }
                    thread(name = "media-conn", isDaemon = true) { handle(ctx, c) }
                }
            }
            s.localPort
        } catch (_: Exception) {
            null
        }
    }

    private fun handle(ctx: Context, c: Socket) {
        c.use { sock ->
            try {
                sock.soTimeout = 30_000
                val input = BufferedInputStream(sock.getInputStream())
                val out = BufferedOutputStream(sock.getOutputStream(), 64 * 1024)
                val requestLine = readLine(input) ?: return
                val headers = HashMap<String, String>()
                while (true) {
                    val line = readLine(input) ?: return
                    if (line.isEmpty()) break
                    val i = line.indexOf(':')
                    if (i > 0) headers[line.substring(0, i).trim().lowercase()] = line.substring(i + 1).trim()
                }
                val parts = requestLine.split(' ')
                if (parts.size < 2) return status(out, 400, "Bad Request")
                val method = parts[0]
                if (method == "OPTIONS") return preflight(out)
                if (method != "GET" && method != "HEAD") return status(out, 405, "Method Not Allowed")
                val path = parts[1].substringBefore('?').split('/')
                // /v/<key>/<id>
                if (path.size != 4 || path[1] != "v" || path[2] != key) return status(out, 404, "Not Found")
                val id = URLDecoder.decode(path[3], "UTF-8")
                val (file, meta) = VideoStore.completeFile(ctx, id) ?: return status(out, 404, "Not Found")
                serve(out, file, meta, headers["range"], method == "HEAD")
            } catch (_: Exception) {
                /* the player closed the connection (seek, pause, left the screen) */
            }
        }
    }

    private fun serve(out: OutputStream, file: java.io.File, meta: VideoStore.Meta, range: String?, headOnly: Boolean) {
        val size = meta.size
        var start = 0L
        var end = size - 1
        var partial = false
        val r = range?.let { rangeRe.find(it.trim()) }
        if (r != null) {
            val (a, b) = r.destructured
            if (a.isEmpty()) {
                val n = b.toLongOrNull() ?: 0
                start = maxOf(0, size - n)
            } else {
                start = a.toLong()
                if (b.isNotEmpty()) end = minOf(b.toLong(), size - 1)
            }
            if (start >= size || start > end) {
                write(out, "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */$size\r\n" + common() + "Content-Length: 0\r\n\r\n")
                out.flush()
                return
            }
            partial = true
        }
        val length = end - start + 1
        val head = StringBuilder()
        head.append(if (partial) "HTTP/1.1 206 Partial Content\r\n" else "HTTP/1.1 200 OK\r\n")
        head.append("Content-Type: ").append(meta.type.ifEmpty { "video/mp4" }).append("\r\n")
        head.append("Content-Length: ").append(length).append("\r\n")
        if (partial) head.append("Content-Range: bytes $start-$end/$size\r\n")
        head.append(common()).append("\r\n")
        write(out, head.toString())
        if (!headOnly) {
            RandomAccessFile(file, "r").use { raf ->
                raf.seek(start)
                val buf = ByteArray(64 * 1024)
                var left = length
                while (left > 0) {
                    val n = raf.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
                    if (n < 0) break
                    out.write(buf, 0, n)
                    left -= n
                }
            }
        }
        out.flush()
    }

    private fun common() =
        "Accept-Ranges: bytes\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Private-Network: true\r\nConnection: close\r\n"

    /** Private Network Access preflight (an https page asking 127.0.0.1). */
    private fun preflight(out: OutputStream) {
        write(
            out,
            "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD\r\n" +
                "Access-Control-Allow-Headers: Range\r\nAccess-Control-Allow-Private-Network: true\r\n" +
                "Content-Length: 0\r\nConnection: close\r\n\r\n",
        )
        out.flush()
    }

    private fun status(out: OutputStream, code: Int, text: String) {
        write(out, "HTTP/1.1 $code $text\r\n" + common() + "Content-Length: 0\r\n\r\n")
        out.flush()
    }

    private fun write(out: OutputStream, s: String) = out.write(s.toByteArray(Charsets.ISO_8859_1))

    private fun readLine(input: InputStream): String? {
        val sb = StringBuilder()
        while (true) {
            val c = input.read()
            if (c < 0) return if (sb.isEmpty()) null else sb.toString()
            if (c == '\n'.code) break
            if (c != '\r'.code) sb.append(c.toChar())
            if (sb.length > 8192) return null
        }
        return sb.toString()
    }
}

package online.jannawebsite.app.media

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters
import online.jannawebsite.app.Net
import java.io.FileOutputStream
import java.io.IOException
import java.net.URLEncoder

/**
 * Downloads one video in full into the app's files, resuming from where the
 * last attempt stopped (the .part file only ever grows by bytes the server
 * confirmed with a matching Content-Range). A dropped connection is a retry
 * with backoff, not a failure; WorkManager waits for a network and keeps
 * going after the app is closed or the phone restarts.
 *
 * The player comes first: while she is watching something that isn't fully
 * on the phone yet, this steps aside (connection closed, progress kept) and
 * carries on once she pauses or leaves the video. Downloading the whole file
 * at full speed while the player streamed it split the server's upload
 * between the two and starved the player — the video kept stopping with
 * «Плохая связь» even on good Wi-Fi.
 */
class VideoDownloadWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {

    companion object {
        const val KEY_ID = "id"
        private const val MB = 1024L * 1024L
        private const val RECHECK_MS = 6 * 3600_000L
        private val contentRange = Regex("^bytes (\\d+)-(\\d+)/(\\d+)$")
        /** A worker may run ~10 minutes; hand over to a fresh one before that. */
        private const val RUN_MS = 8 * 60_000L
    }

    /** Thrown mid-download when she starts watching: stop, keep what we have. */
    private class Yield : IOException("player first")

    private var lastYieldCheck = 0L

    private fun mustYield(): Boolean {
        val now = System.currentTimeMillis()
        if (now - lastYieldCheck < 1000) return false
        lastYieldCheck = now
        return VideoStore.playerStreaming(applicationContext)
    }

    /** Waits while she watches from the network. False = still watching when this worker's time is up. */
    private fun waitForTurn(deadline: Long): Boolean {
        while (VideoStore.playerStreaming(applicationContext)) {
            if (isStopped || System.currentTimeMillis() > deadline) return false
            try { Thread.sleep(2000) } catch (_: InterruptedException) { return false }
        }
        return true
    }

    override fun doWork(): Result {
        val ctx = applicationContext
        val id = inputData.getString(KEY_ID) ?: return Result.success()
        if (!VideoStore.validId(id)) return Result.success()
        val policy = VideoStore.policy(ctx)
        if (!policy.enabled) return Result.success()
        val meta = VideoStore.readMeta(ctx, id) ?: return Result.success() // evicted meanwhile
        val path = "/api/media/" + URLEncoder.encode(id, "UTF-8")

        return try {
            if (meta.complete && VideoStore.completeFile(ctx, id) != null) {
                // Already on the phone: now and then check the server still has
                // the same file (deleted → gone here too; replaced → fetch again).
                if (System.currentTimeMillis() - meta.checkedAt < RECHECK_MS) return Result.success()
                if (!stillSame(ctx, path, meta)) return Result.success()
                meta.checkedAt = System.currentTimeMillis()
                VideoStore.writeMeta(ctx, meta)
                return Result.success()
            }
            val deadline = System.currentTimeMillis() + RUN_MS
            while (true) {
                if (!waitForTurn(deadline)) {
                    if (isStopped) return Result.retry()
                    VideoStore.requeue(ctx, id) // runs again right after this one ends
                    return Result.success()
                }
                val fresh = VideoStore.readMeta(ctx, id) ?: return Result.success()
                try {
                    return download(ctx, id, path, fresh, policy.maxFileMB * MB)
                } catch (_: Yield) {
                    // she started watching: loop back and wait for her to finish
                }
            }
            @Suppress("UNREACHABLE_CODE")
            Result.success()
        } catch (e: Net.HttpError) {
            if (e.code == 401) Result.failure() else Result.retry()
        } catch (_: IOException) {
            Result.retry()
        }
    }

    /** False when the stored copy was dropped (deleted on the server, or changed and queued again). */
    private fun stillSame(ctx: Context, path: String, meta: VideoStore.Meta): Boolean {
        val conn = Net.open(ctx, path, headers = mapOf("Range" to "bytes=0-0"))
        try {
            val code = conn.responseCode
            if (code == 404) { VideoStore.delete(ctx, meta.id); return false }
            if (code != 206) throw Net.HttpError(code)
            val cr = contentRange.find(conn.getHeaderField("Content-Range") ?: "") ?: throw IOException("no range")
            val size = cr.groupValues[3].toLong()
            val etag = conn.getHeaderField("ETag") ?: ""
            if (size != meta.size || etag != meta.etag) {
                val fresh = VideoStore.Meta(meta.id, playedAt = meta.playedAt)
                VideoStore.delete(ctx, meta.id)
                VideoStore.writeMeta(ctx, fresh)
                VideoStore.enqueue(ctx, meta.id)
                return false
            }
            return true
        } finally {
            conn.disconnect()
        }
    }

    private fun download(ctx: Context, id: String, path: String, meta: VideoStore.Meta, maxBytes: Long): Result {
        val part = VideoStore.partFile(ctx, id)
        // A partial file only makes sense against the same server file.
        if (meta.size <= 0 || meta.etag.isEmpty()) part.delete()
        var have = part.length()
        if (meta.size > 0 && have > meta.size) { part.delete(); have = 0 }

        val conn = Net.open(ctx, path, headers = mapOf("Range" to "bytes=$have-"))
        conn.readTimeout = 45_000
        try {
            val code = conn.responseCode
            if (code == 404) { VideoStore.delete(ctx, id); return Result.success() }
            if (code == 416 && meta.size > 0 && have == meta.size) return finish(ctx, id, meta)
            if (code != 206 && code != 200) throw Net.HttpError(code)

            val etag = conn.getHeaderField("ETag") ?: ""
            val type = (conn.contentType ?: meta.type).substringBefore(';').trim()
            val size: Long
            val start: Long
            if (code == 206) {
                val cr = contentRange.find(conn.getHeaderField("Content-Range") ?: "") ?: throw IOException("no range")
                start = cr.groupValues[1].toLong()
                size = cr.groupValues[3].toLong()
            } else {
                start = 0
                size = conn.contentLengthLong
                if (size <= 0) throw IOException("no length")
            }

            if (size > maxBytes) {
                // Too big to keep on a phone: remember, so playing it again doesn't start over.
                part.delete()
                VideoStore.writeMeta(ctx, meta.copy(size = size, tooBig = true, complete = false))
                return Result.success()
            }
            val changed = meta.size > 0 && (meta.size != size || meta.etag != etag)
            val append = start == have && !changed && have > 0
            if (!append && start != 0L) { part.delete(); throw IOException("restart") }
            if (!append) part.delete()

            val latest = VideoStore.readMeta(ctx, id) ?: return Result.success() // evicted meanwhile
            meta.playedAt = maxOf(meta.playedAt, latest.playedAt)
            meta.size = size; meta.etag = etag; meta.type = type; meta.complete = false
            VideoStore.writeMeta(ctx, meta)

            conn.inputStream.use { input ->
                FileOutputStream(part, append).use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        if (isStopped) return Result.retry()
                        if (mustYield()) { out.flush(); throw Yield() }
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                    }
                    out.fd.sync()
                }
            }
            if (part.length() != size) throw IOException("short")
            return finish(ctx, id, meta)
        } finally {
            conn.disconnect()
        }
    }

    private fun finish(ctx: Context, id: String, meta: VideoStore.Meta): Result {
        val part = VideoStore.partFile(ctx, id)
        val data = VideoStore.dataFile(ctx, id)
        data.delete()
        if (!part.renameTo(data)) throw IOException("rename")
        // Still wanted? (evicted or turned off while downloading)
        if (VideoStore.readMeta(ctx, id) == null) { data.delete(); return Result.success() }
        meta.complete = true
        meta.checkedAt = System.currentTimeMillis()
        VideoStore.readMeta(ctx, id)?.let { meta.playedAt = maxOf(meta.playedAt, it.playedAt) }
        VideoStore.writeMeta(ctx, meta)
        VideoStore.evict(ctx)
        VideoStore.report(ctx)
        return Result.success()
    }
}

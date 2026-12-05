package online.jannawebsite.app.media

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import online.jannawebsite.app.Net
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Her offline videos, as real files in the app's private storage (which the
 * OS never clears the way it clears a browser's cache).
 *
 * The rule (numbers from /dev, /api/media-cache/policy):
 *   - Whatever she plays is downloaded in full, in the background
 *     (WorkManager: survives the app being closed, resumes after a drop),
 *     while the player streams it straight from the server as usual.
 *   - Once complete and its size verified, it plays from the phone.
 *   - Playing it again refreshes it. Not played for keepDays → removed.
 *   - Bigger than maxFileMB (default 1 GB) → never kept.
 *   - Kept while the phone has room: at least max(1 GB, 10% of storage) is
 *     always left free; to make room, least recently played go first. The
 *     one playing right now is never removed.
 * She sees none of it: a stored video simply plays, with or without signal.
 *
 * Layout: files/videos/<id>.json (meta), <id>.part while downloading,
 * <id>.bin once complete. Only complete files are ever served.
 */
object VideoStore {
    private const val MB = 1024L * 1024L
    private const val PREFS = "videos"
    private const val KEY_POLICY = "policy"

    data class Policy(val enabled: Boolean, val keepDays: Int, val maxFileMB: Int)

    data class Meta(
        val id: String,
        var size: Long = -1,
        var type: String = "video/mp4",
        var etag: String = "",
        var playedAt: Long = 0,
        var complete: Boolean = false,
        var checkedAt: Long = 0,
        var tooBig: Boolean = false,
    ) {
        fun toJson() = JSONObject()
            .put("size", size).put("type", type).put("etag", etag).put("playedAt", playedAt)
            .put("complete", complete).put("checkedAt", checkedAt).put("tooBig", tooBig)

        companion object {
            fun from(id: String, o: JSONObject) = Meta(
                id, o.optLong("size", -1), o.optString("type", "video/mp4"), o.optString("etag", ""),
                o.optLong("playedAt", 0), o.optBoolean("complete", false), o.optLong("checkedAt", 0),
                o.optBoolean("tooBig", false),
            )
        }
    }

    private val lock = Any()

    /** The file on screen right now — never evicted. */
    @Volatile var currentId: String? = null

    private val idRe = Regex("^[A-Za-z0-9_-]{1,100}$")
    fun validId(id: String) = idRe.matches(id)

    fun dir(ctx: Context): File = File(ctx.filesDir, "videos").apply { mkdirs() }
    fun metaFile(ctx: Context, id: String) = File(dir(ctx), "$id.json")
    fun partFile(ctx: Context, id: String) = File(dir(ctx), "$id.part")
    fun dataFile(ctx: Context, id: String) = File(dir(ctx), "$id.bin")

    fun policy(ctx: Context): Policy {
        val raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_POLICY, null)
        val o = try { if (raw != null) JSONObject(raw) else JSONObject() } catch (_: Exception) { JSONObject() }
        return Policy(
            o.optBoolean("enabled", true), o.optInt("keepDays", 7), o.optInt("maxFileMB", 1024),
        )
    }

    fun refreshPolicy(ctx: Context) {
        try {
            val p = Net.getJson(ctx, "/api/media-cache/policy").getJSONObject("policy")
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_POLICY, p.toString()).apply()
        } catch (_: Exception) { /* offline: keep the last one */ }
    }

    fun readMeta(ctx: Context, id: String): Meta? = synchronized(lock) {
        val f = metaFile(ctx, id)
        if (!f.exists()) return null
        try { Meta.from(id, JSONObject(f.readText())) } catch (_: Exception) { null }
    }

    fun writeMeta(ctx: Context, meta: Meta) = synchronized(lock) {
        val f = metaFile(ctx, meta.id)
        val tmp = File(f.path + ".tmp")
        tmp.writeText(meta.toJson().toString())
        tmp.renameTo(f)
    }

    fun delete(ctx: Context, id: String) = synchronized(lock) {
        metaFile(ctx, id).delete(); partFile(ctx, id).delete(); dataFile(ctx, id).delete()
    }

    fun all(ctx: Context): List<Meta> =
        dir(ctx).listFiles { f -> f.name.endsWith(".json") }?.mapNotNull { readMeta(ctx, it.name.removeSuffix(".json")) } ?: emptyList()

    /** A complete copy on the phone, or null (→ stream from the server as usual). */
    fun completeFile(ctx: Context, id: String): Pair<File, Meta>? {
        val meta = readMeta(ctx, id) ?: return null
        if (!meta.complete) return null
        val f = dataFile(ctx, id)
        return if (f.exists() && f.length() == meta.size) f to meta else null
    }

    /** She pressed play: keep it (or refresh it) and make sure it's downloading. */
    fun notePlayed(ctx: Context, id: String) {
        if (!validId(id)) return
        currentId = id
        if (!policy(ctx).enabled) return
        val meta = readMeta(ctx, id) ?: Meta(id)
        if (meta.tooBig && meta.size > policy(ctx).maxFileMB * MB) return
        meta.tooBig = false // the limit may have been raised since
        meta.playedAt = System.currentTimeMillis()
        writeMeta(ctx, meta)
        enqueue(ctx, id)
    }

    /** She paused, left the video, or left the app. */
    fun noteClosed(id: String) {
        if (currentId == id) currentId = null
    }

    fun enqueue(ctx: Context, id: String) {
        val req = OneTimeWorkRequestBuilder<VideoDownloadWorker>()
            .setInputData(workDataOf(VideoDownloadWorker.KEY_ID to id))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 20, TimeUnit.SECONDS)
            .addTag("video-download")
            .build()
        WorkManager.getInstance(ctx).enqueueUniqueWork("dl-$id", ExistingWorkPolicy.KEEP, req)
    }

    /** Re-queue anything unfinished (after a reboot, a long offline spell, a policy change). */
    fun resumeAll(ctx: Context) {
        if (!policy(ctx).enabled) return
        val max = policy(ctx).maxFileMB * MB
        for (m in all(ctx)) if (!m.complete && !(m.tooBig && m.size > max)) enqueue(ctx, m.id)
    }

    /** Space that is never used for videos: max(1 GB, 10% of the phone's storage). */
    private fun margin(ctx: Context): Long = maxOf(1024 * MB, ctx.filesDir.totalSpace / 10)

    /** The phone still has more free than the safety margin. */
    fun hasFreeMargin(ctx: Context): Boolean = ctx.filesDir.usableSpace > margin(ctx)

    /**
     * Room for [bytes] more, keeping the margin free: drops least recently
     * played videos (never [keepId] or the one on screen) until it fits.
     * False if it can't fit even then — nothing more is saved for now.
     */
    fun makeRoom(ctx: Context, bytes: Long, keepId: String): Boolean = synchronized(lock) {
        val need = { ctx.filesDir.usableSpace - bytes > margin(ctx) }
        if (need()) return true
        val victims = all(ctx).filter { it.id != keepId && it.id != currentId }.sortedBy { it.playedAt }
        for (m in victims) {
            delete(ctx, m.id)
            if (need()) return true
        }
        false
    }

    private fun storedBytes(ctx: Context, m: Meta): Long =
        if (m.complete) dataFile(ctx, m.id).length() else partFile(ctx, m.id).length()

    /** Not played for keepDays → gone; then least recently played while the phone is short on space. */
    fun evict(ctx: Context) {
        val p = policy(ctx)
        val metas = all(ctx)
        if (!p.enabled) {
            for (m in metas) if (m.id != currentId) delete(ctx, m.id)
            return
        }
        val cutoff = System.currentTimeMillis() - p.keepDays * 24L * 3600_000L
        val keep = mutableListOf<Meta>()
        for (m in metas) {
            if (m.id == currentId) { keep.add(m); continue }
            if (m.playedAt < cutoff || (m.size > 0 && m.size > p.maxFileMB * MB)) delete(ctx, m.id) else keep.add(m)
        }
        keep.sortBy { it.playedAt }
        // The phone itself is running out (other apps, photos): give space back.
        for (m in keep) {
            if (hasFreeMargin(ctx)) break
            if (m.id == currentId) continue
            delete(ctx, m.id)
        }
    }

    /** What this phone holds, for the /dev panel (same shape as the website's report). */
    fun report(ctx: Context) {
        try {
            val metas = all(ctx)
            val files = JSONArray()
            var usage = 0L
            for (m in metas) {
                val bytes = storedBytes(ctx, m)
                usage += bytes
                files.put(
                    JSONObject().put("id", m.id).put("size", if (m.size > 0) m.size else JSONObject.NULL)
                        .put("storedBytes", bytes).put("complete", m.complete).put("playedAt", m.playedAt),
                )
            }
            val body = JSONObject()
                .put("usage", usage)
                .put("quota", usage + ctx.filesDir.usableSpace)
                .put("persisted", true)
                .put("appVersion", online.jannawebsite.app.BuildConfig.VERSION_CODE)
                .put("files", files)
            Net.post(ctx, "/api/media-cache/report", body)
        } catch (_: Exception) { /* offline: the next one carries it */ }
    }
}

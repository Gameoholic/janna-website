package online.jannawebsite.app

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * «Обновить приложение»: downloads the newer APK from /app.apk into the app's
 * cache and opens Android's installer on it — no hunting through Downloads.
 *
 * Android's own rule (not ours to skip): the very first time, the phone asks
 * to allow this app to install apps («Разрешить установку из этого
 * источника»). We open that switch for her and continue the install as soon
 * as she comes back with it on.
 */
object Updater {
    /** 'downloading' | 'ready' | 'failed' — reported to the page via [report]. */
    private var pendingFile: File? = null
    private var askedToAllow = false

    fun start(activity: Activity, report: (String) -> Unit) {
        thread {
            val file = try { download(activity) } catch (_: Exception) { null }
            activity.runOnUiThread {
                if (file == null) { report("failed"); return@runOnUiThread }
                report("ready")
                pendingFile = file
                continueInstall(activity)
            }
        }
    }

    /** Called on start and from onResume: installs once the phone allows it. */
    fun continueInstall(activity: Activity) {
        val file = pendingFile ?: return
        if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
            if (askedToAllow) {
                // Came back without switching it on: stop here (no loop); the
                // button is still there to try again.
                askedToAllow = false
                pendingFile = null
                return
            }
            askedToAllow = true
            try {
                activity.startActivity(
                    Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName)),
                )
            } catch (_: Exception) {
                pendingFile = null
                openLink(activity)
            }
            return // onResume brings us back here
        }
        pendingFile = null
        askedToAllow = false
        try {
            val uri = FileProvider.getUriForFile(activity, activity.packageName + ".files", file)
            val intent = Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            activity.startActivity(intent)
        } catch (_: Exception) {
            openLink(activity)
        }
    }

    /** Last resort: the plain link, which the phone downloads and offers to install. */
    private fun openLink(activity: Activity) {
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(Net.origin + "/app.apk")))
        } catch (_: Exception) { }
    }

    private fun download(activity: Activity): File {
        val dir = File(activity.cacheDir, "update").apply { mkdirs() }
        val out = File(dir, "MoyDisk.apk")
        val tmp = File(dir, "MoyDisk.apk.part")
        val conn = URL(Net.origin + "/app.apk").openConnection() as HttpURLConnection
        conn.connectTimeout = 15_000
        conn.readTimeout = 60_000
        try {
            if (conn.responseCode != 200) throw IOException("HTTP " + conn.responseCode)
            conn.inputStream.use { input -> FileOutputStream(tmp).use { input.copyTo(it, 64 * 1024) } }
            val expected = conn.contentLengthLong
            if (expected > 0 && tmp.length() != expected) throw IOException("short")
        } finally {
            conn.disconnect()
        }
        out.delete()
        if (!tmp.renameTo(out)) throw IOException("rename")
        return out
    }
}

package online.jannawebsite.app.alarm

import android.content.Context
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import online.jannawebsite.app.Net

/**
 * While an alarm rings on this phone, keeps asking the server whether it was
 * already answered on another device («OK» anywhere stops it everywhere).
 * There's no push into a WebView app, so asking is the only way to hear it.
 */
class AlarmWatchWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    companion object {
        fun start(ctx: Context, id: String) {
            val req = OneTimeWorkRequestBuilder<AlarmWatchWorker>()
                .setInputData(workDataOf("id" to id))
                .setConstraints(Alarms.networkConstraints())
                .build()
            WorkManager.getInstance(ctx).enqueueUniqueWork("watch-$id", ExistingWorkPolicy.REPLACE, req)
        }

        fun stop(ctx: Context, id: String) {
            WorkManager.getInstance(ctx).cancelUniqueWork("watch-$id")
        }
    }

    override fun doWork(): Result {
        val ctx = applicationContext
        val id = inputData.getString("id") ?: return Result.success()
        val until = System.currentTimeMillis() + 8 * 60_000L
        while (System.currentTimeMillis() < until) {
            try { Thread.sleep(10_000) } catch (_: InterruptedException) { return Result.success() }
            if (isStopped || !Alarms.isRinging(ctx, id)) return Result.success()
            try {
                Alarms.apply(ctx, Net.getJson(ctx, "/api/app/schedule"))
            } catch (_: Exception) { /* no signal this round */ }
            if (!Alarms.isRinging(ctx, id)) return Result.success()
        }
        // Still ringing after 8 minutes: keep watching (a worker may only run ~10).
        start(ctx, id)
        return Result.success()
    }
}

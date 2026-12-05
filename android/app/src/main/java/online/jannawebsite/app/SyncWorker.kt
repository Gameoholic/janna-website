package online.jannawebsite.app

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters
import online.jannawebsite.app.alarm.Alarms
import online.jannawebsite.app.media.VideoStore

/** Every ~15 minutes, app open or not: reminders, offline-video upkeep, the /dev report. */
class SyncWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        val ctx = applicationContext
        Alarms.sync(ctx)
        VideoStore.refreshPolicy(ctx)
        VideoStore.evict(ctx)
        VideoStore.resumeAll(ctx)
        VideoStore.report(ctx)
        return Result.success()
    }
}

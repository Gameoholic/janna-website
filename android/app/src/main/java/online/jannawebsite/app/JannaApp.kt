package online.jannawebsite.app

import android.app.Application
import android.content.Context
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import online.jannawebsite.app.alarm.Alarms
import java.util.concurrent.TimeUnit

class JannaApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Alarms.createChannels(this)
        schedulePeriodic(this)
    }

    companion object {
        fun schedulePeriodic(ctx: Context) {
            val req = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES).build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork("sync", ExistingPeriodicWorkPolicy.KEEP, req)
        }
    }
}

package online.jannawebsite.app.alarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import online.jannawebsite.app.JannaApp
import org.json.JSONObject
import kotlin.concurrent.thread

/** An alarm or heads-up set by [Alarms] is due. */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val raw = intent.getStringExtra("item") ?: return
        val item = try { JSONObject(raw) } catch (_: Exception) { return }
        Alarms.onFire(ctx, item)
    }
}

/** «OK» / «Через 5 минут» pressed on the notification. */
class AlarmActionReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val id = intent.getStringExtra("id") ?: return
        val action = intent.getStringExtra("action") ?: return
        Alarms.handle(ctx, id, action, send = true)
    }
}

/** Alarms don't survive a restart (or a clock change): set them all again. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val pending = goAsync()
        thread {
            try {
                JannaApp.schedulePeriodic(ctx)
                if (!Alarms.sync(ctx)) Alarms.apply(ctx, Alarms.lastSchedule(ctx), fresh = false)
                if (intent.action == Intent.ACTION_BOOT_COMPLETED) Alarms.reannounce(ctx)
            } finally {
                pending.finish()
            }
        }
    }
}

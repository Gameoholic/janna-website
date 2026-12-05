package online.jannawebsite.app.alarm

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import online.jannawebsite.app.MainActivity
import online.jannawebsite.app.Net
import online.jannawebsite.app.R
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Reminders inside the app (P9). Web Push doesn't exist in an Android
 * WebView, so instead of waiting to be woken by the server, the app keeps a
 * copy of the schedule (/api/app/schedule) and sets real alarm-clock alarms:
 * they ring on time with the app closed, the phone locked, or no signal.
 *
 * Ringing = a full-screen, looping, alarm-volume notification that turns the
 * screen on and opens the app, where the website's own takeover takes over.
 * «OK» anywhere stops it everywhere: here it's sent to the server (queued
 * until there's signal), and while it rings the app keeps asking the server
 * whether it was already answered on another device.
 */
object Alarms {
    const val CHANNEL_ALARM = "alarm"
    const val CHANNEL_LEAD = "lead"
    private const val PREFS = "alarms"
    private const val SNOOZE_MS = 5 * 60_000L
    private const val GRACE_MS = 30_000L

    private val lock = Any()

    fun createChannels(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        val sound = Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + ctx.packageName + "/" + R.raw.alarm)
        val alarm = NotificationChannel(CHANNEL_ALARM, ctx.getString(R.string.channel_alarm), NotificationManager.IMPORTANCE_HIGH).apply {
            setSound(sound, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 600, 200, 600, 200, 600)
            setBypassDnd(true)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        val lead = NotificationChannel(CHANNEL_LEAD, ctx.getString(R.string.channel_lead), NotificationManager.IMPORTANCE_HIGH).apply {
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 300, 150, 300)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        nm.createNotificationChannel(alarm)
        nm.createNotificationChannel(lead)
    }

    /* ----------------------------- stored state ----------------------------- */

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun obj(ctx: Context, key: String): JSONObject =
        try { JSONObject(prefs(ctx).getString(key, "{}")!!) } catch (_: Exception) { JSONObject() }
    private fun put(ctx: Context, key: String, o: Any) { prefs(ctx).edit().putString(key, o.toString()).commit() }

    /** Alarms ringing on this phone right now (payloads in the website's ActiveAlarm shape). */
    fun ringing(ctx: Context): JSONArray = synchronized(lock) {
        val r = obj(ctx, "ringing")
        val out = JSONArray()
        for (k in r.keys()) out.put(r.getJSONObject(k))
        out
    }

    fun isRinging(ctx: Context, id: String) = synchronized(lock) { obj(ctx, "ringing").has(id) }

    private fun pageAlarm(item: JSONObject) = JSONObject()
        .put("id", item.getString("id")).put("text", item.optString("text"))
        .put("dueAt", item.optLong("dueAt")).put("time", item.optString("time"))
        .put("date", item.optString("date")).put("snoozeUsed", item.optBoolean("snoozeUsed"))

    /* ----------------------------- schedule ----------------------------- */

    /** Fetches the schedule and (re)sets every alarm. Safe to call often; silent offline. */
    fun sync(ctx: Context): Boolean {
        val schedule = try { Net.getJson(ctx, "/api/app/schedule") } catch (_: Exception) { return false }
        apply(ctx, schedule)
        return true
    }

    fun lastSchedule(ctx: Context): JSONObject = synchronized(lock) { obj(ctx, "schedule") }

    fun apply(ctx: Context, schedule: JSONObject, fresh: Boolean = true) = synchronized(lock) {
        put(ctx, "schedule", schedule)
        val now = System.currentTimeMillis()
        val alarms = schedule.optJSONArray("alarms") ?: JSONArray()
        val byId = HashMap<String, JSONObject>()
        for (i in 0 until alarms.length()) alarms.getJSONObject(i).let { byId[it.getString("id")] = it }

        // Answered elsewhere (or deleted) while ringing here → stop here too.
        // Only the server's own fresh answer can say so — never a stale copy.
        val ringing = if (fresh) obj(ctx, "ringing") else JSONObject()
        for (id in ringing.keys().asSequence().toList()) {
            val item = byId[id]
            val stillOn = item != null && (item.optString("status") == "ringing" || now < item.optLong("at") + GRACE_MS)
            if (!stillOn) stopLocal(ctx, id)
        }
        reschedule(ctx)
    }

    private fun reschedule(ctx: Context) {
        val am = ctx.getSystemService(AlarmManager::class.java)
        val schedule = obj(ctx, "schedule")
        val handled = obj(ctx, "handled")
        val fired = obj(ctx, "fired")
        val localSnooze = obj(ctx, "localSnooze")
        val now = System.currentTimeMillis()

        // Forget everything set last time; set it again from the fresh list.
        val old = try { JSONArray(prefs(ctx).getString("set", "[]")) } catch (_: Exception) { JSONArray() }
        for (i in 0 until old.length()) am.cancel(firePi(ctx, old.getString(i), null))
        val set = JSONArray()

        val alarms = schedule.optJSONArray("alarms") ?: JSONArray()
        val serverSnoozed = HashSet<String>()
        val items = ArrayList<JSONObject>()
        for (i in 0 until alarms.length()) {
            val a = alarms.getJSONObject(i)
            if (a.optBoolean("snoozeUsed")) serverSnoozed.add(a.getString("id"))
            items.add(a)
        }
        // A snooze she pressed here with no signal: ring again in 5 minutes regardless.
        for (id in localSnooze.keys()) if (id !in serverSnoozed) items.add(localSnooze.getJSONObject(id))

        for (a in items) {
            val id = a.getString("id")
            if (handled.has(id)) continue
            val key = alarmKey(a)
            if (fired.has(key)) continue
            val at = a.optLong("at")
            if (at <= now) {
                if (a.optString("status") == "ringing" || a.has("local")) fire(ctx, a)
                continue
            }
            val slot = "a:$id"
            val pi = firePi(ctx, slot, a.put("kind", "alarm"))
            val show = PendingIntent.getActivity(ctx, 1, Intent(ctx, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
            am.setAlarmClock(AlarmManager.AlarmClockInfo(at, show), pi)
            set.put(slot)
        }

        val leads = schedule.optJSONArray("leads") ?: JSONArray()
        for (i in 0 until leads.length()) {
            val l = leads.getJSONObject(i)
            val at = l.optLong("at")
            val slot = "l:" + l.getString("id") + "@" + at
            if (at <= now || fired.has(slot) || handled.has(l.getString("id"))) continue
            val pi = firePi(ctx, slot, l.put("kind", "lead").put("key", slot))
            if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            }
            set.put(slot)
        }
        put(ctx, "set", set)
        prune(ctx)
    }

    private fun alarmKey(a: JSONObject) = "a:" + a.getString("id") + "#" + (if (a.optBoolean("snoozeUsed")) 1 else 0)

    private fun firePi(ctx: Context, slot: String, item: JSONObject?): PendingIntent {
        val intent = Intent(ctx, AlarmReceiver::class.java)
            .setAction("online.jannawebsite.app.FIRE")
            .setData(Uri.parse("janna://fire/" + Uri.encode(slot)))
        if (item != null) intent.putExtra("item", item.toString())
        return PendingIntent.getBroadcast(ctx, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun prune(ctx: Context) {
        val cutoff = System.currentTimeMillis() - 3 * 24 * 3600_000L
        for (name in listOf("fired", "handled")) {
            val o = obj(ctx, name)
            for (k in o.keys().asSequence().toList()) if (o.optLong(k) < cutoff) o.remove(k)
            put(ctx, name, o)
        }
        val ls = obj(ctx, "localSnooze")
        for (k in ls.keys().asSequence().toList()) if (ls.getJSONObject(k).optLong("at") < cutoff) ls.remove(k)
        put(ctx, "localSnooze", ls)
    }

    /* ----------------------------- ringing ----------------------------- */

    fun onFire(ctx: Context, item: JSONObject) {
        if (item.optString("kind") == "lead") {
            synchronized(lock) {
                val fired = obj(ctx, "fired")
                val key = item.optString("key")
                if (fired.has(key)) return
                fired.put(key, System.currentTimeMillis()); put(ctx, "fired", fired)
            }
            showLead(ctx, item)
            return
        }
        synchronized(lock) {
            if (obj(ctx, "handled").has(item.getString("id"))) return
            fire(ctx, item)
        }
    }

    private fun fire(ctx: Context, a: JSONObject) {
        val id = a.getString("id")
        val key = alarmKey(a)
        val fired = obj(ctx, "fired")
        if (fired.has(key)) return
        fired.put(key, System.currentTimeMillis()); put(ctx, "fired", fired)
        val ls = obj(ctx, "localSnooze"); if (ls.has(id)) { ls.remove(id); put(ctx, "localSnooze", ls) }
        val ringing = obj(ctx, "ringing")
        val payload = pageAlarm(a)
        ringing.put(id, payload); put(ctx, "ringing", ringing)
        showAlarm(ctx, a)
        MainActivity.deliverAlarm(payload)
        AlarmWatchWorker.start(ctx, id)
    }

    private fun notifId(id: String) = ("alarm:$id").hashCode()

    private fun showAlarm(ctx: Context, a: JSONObject) {
        val id = a.getString("id")
        val open = Intent(ctx, MainActivity::class.java)
            .putExtra(MainActivity.EXTRA_ALARM, id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val openPi = PendingIntent.getActivity(ctx, notifId(id), open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val b = NotificationCompat.Builder(ctx, CHANNEL_ALARM)
            .setSmallIcon(R.drawable.ic_stat_bell)
            .setContentTitle(a.optString("title", ctx.getString(R.string.alarm_title)))
            .setContentText(a.optString("text"))
            .setStyle(NotificationCompat.BigTextStyle().bigText(a.optString("body", a.optString("text"))))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setContentIntent(openPi)
            .setFullScreenIntent(openPi, true)
            .addAction(0, ctx.getString(R.string.action_ok), actionPi(ctx, id, "dismiss"))
        if (!a.optBoolean("snoozeUsed")) b.addAction(0, ctx.getString(R.string.action_snooze), actionPi(ctx, id, "snooze"))
        val n = b.build()
        n.flags = n.flags or Notification.FLAG_INSISTENT // the sound loops until she answers
        try { ctx.getSystemService(NotificationManager::class.java).notify(notifId(id), n) } catch (_: SecurityException) {}
    }

    private fun actionPi(ctx: Context, id: String, action: String): PendingIntent {
        val i = Intent(ctx, AlarmActionReceiver::class.java)
            .setAction("online.jannawebsite.app.$action")
            .setData(Uri.parse("janna://action/$action/" + Uri.encode(id)))
            .putExtra("id", id).putExtra("action", action)
        return PendingIntent.getBroadcast(ctx, 0, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun showLead(ctx: Context, l: JSONObject) {
        val open = PendingIntent.getActivity(ctx, 2, Intent(ctx, MainActivity::class.java).setData(Uri.parse(Net.origin + "/reminders/")),
            PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(ctx, CHANNEL_LEAD)
            .setSmallIcon(R.drawable.ic_stat_bell)
            .setContentTitle(l.optString("title"))
            .setContentText(l.optString("body"))
            .setStyle(NotificationCompat.BigTextStyle().bigText(l.optString("body")))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(open)
            .build()
        try { ctx.getSystemService(NotificationManager::class.java).notify(l.optString("key").hashCode(), n) } catch (_: SecurityException) {}
    }

    /** The website's takeover is on screen for these: it plays its own sound, so the notification goes quiet. */
    fun shownInPage(ctx: Context, ids: List<String>) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        for (id in ids) if (isRinging(ctx, id)) nm.cancel(notifId(id))
    }

    /** She left the app with an alarm still unanswered: ring from the notification again. */
    fun reannounce(ctx: Context) = synchronized(lock) {
        val schedule = obj(ctx, "schedule").optJSONArray("alarms") ?: JSONArray()
        val ringing = obj(ctx, "ringing")
        for (id in ringing.keys()) {
            var item: JSONObject = ringing.getJSONObject(id)
            for (i in 0 until schedule.length()) if (schedule.getJSONObject(i).getString("id") == id) item = schedule.getJSONObject(i)
            showAlarm(ctx, item)
        }
    }

    /**
     * She answered (here, in the notification, or in the website's takeover).
     * [send]: also tell the server — queued until there's signal.
     */
    fun handle(ctx: Context, id: String, action: String, send: Boolean) = synchronized(lock) {
        val item = obj(ctx, "ringing").optJSONObject(id)
        stopLocal(ctx, id)
        if (action == "dismiss") {
            val handled = obj(ctx, "handled"); handled.put(id, System.currentTimeMillis()); put(ctx, "handled", handled)
        } else if (action == "snooze" && item != null && !item.optBoolean("snoozeUsed")) {
            val again = JSONObject(item.toString())
                .put("snoozeUsed", true).put("at", System.currentTimeMillis() + SNOOZE_MS).put("local", true)
                .put("title", ctx.getString(R.string.alarm_title))
                .put("body", item.optString("text") + "\n" + item.optString("time"))
            val ls = obj(ctx, "localSnooze"); ls.put(id, again); put(ctx, "localSnooze", ls)
            reschedule(ctx)
        }
        if (send && (action == "dismiss" || action == "snooze")) PostWorker.enqueue(ctx, id, action)
    }

    /** Silences this phone only. */
    fun stopLocal(ctx: Context, id: String) = synchronized(lock) {
        val ringing = obj(ctx, "ringing")
        if (ringing.has(id)) { ringing.remove(id); put(ctx, "ringing", ringing) }
        ctx.getSystemService(NotificationManager::class.java).cancel(notifId(id))
        AlarmWatchWorker.stop(ctx, id)
        MainActivity.stopAlarmInPage(id)
    }

    fun networkConstraints(): Constraints = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
}

/** Sends a dismiss/snooze she pressed with no signal, as soon as there is some. */
class PostWorker(ctx: Context, params: androidx.work.WorkerParameters) : androidx.work.Worker(ctx, params) {
    companion object {
        fun enqueue(ctx: Context, id: String, action: String) {
            val req = OneTimeWorkRequestBuilder<PostWorker>()
                .setInputData(workDataOf("id" to id, "action" to action))
                .setConstraints(Alarms.networkConstraints())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(ctx).enqueueUniqueWork("post-$id", ExistingWorkPolicy.APPEND_OR_REPLACE, req)
        }
    }

    override fun doWork(): Result {
        val id = inputData.getString("id") ?: return Result.success()
        val action = inputData.getString("action") ?: return Result.success()
        return try {
            val code = Net.post(applicationContext, "/api/reminders/" + Uri.encode(id) + "/" + action)
            when {
                code in 200..299 || code == 404 || code == 400 -> { Alarms.sync(applicationContext); Result.success() }
                code == 401 -> Result.failure()
                else -> Result.retry()
            }
        } catch (_: Exception) {
            Result.retry()
        }
    }
}

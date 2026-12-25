package io.github.spotlootwin.phone

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import io.github.spotlootwin.core.Offer
import io.github.spotlootwin.core.alertBody
import io.github.spotlootwin.core.alertTitle

/** The phone's own alerts, raised by the phone's own check: nothing here waits for the PC. */
object Notify {
    private const val NEW = "new-games"
    private const val ENDING = "ending-soon"
    private const val NEEDS = "needs-you"

    fun channels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(NEW, "New free games", NotificationManager.IMPORTANCE_HIGH).apply { description = "A game just became free to keep" })
        nm.createNotificationChannel(NotificationChannel(NEEDS, "Needs you", NotificationManager.IMPORTANCE_HIGH).apply { description = "A claim stopped at a captcha or a sign-in: one tap opens it here" })
        nm.createNotificationChannel(NotificationChannel(ENDING, "Ending soon", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "A free game you have not looted ends within a day" })
    }

    private fun allowed(context: Context) = Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun lootIntent(context: Context, o: Offer, code: Int): PendingIntent =
        PendingIntent.getActivity(context, code, StoreActivity.intent(context, o), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun openApp(context: Context): PendingIntent =
        PendingIntent.getActivity(context, 0, context.packageManager.getLaunchIntentForPackage(context.packageName), PendingIntent.FLAG_IMMUTABLE)

    fun newGames(context: Context, list: List<Offer>) = post(context, NEW, list) { "Free now: ${it.title}" }

    /** Games another device could not finish (a captcha, a sign-in): one notification each, one tap opens it here. */
    fun needsYou(context: Context, list: List<Triple<String, io.github.spotlootwin.core.Need, Offer?>>) {
        if (list.isEmpty() || !allowed(context)) return
        val nm = NotificationManagerCompat.from(context)
        try {
            for ((id, n, o) in list.take(5)) {
                val code = (NEEDS + id).hashCode()
                val open = PendingIntent.getActivity(context, code, if (o != null) StoreActivity.intent(context, o) else StoreActivity.forId(context, id, n.t, n.s), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                nm.notify(code, NotificationCompat.Builder(context, NEEDS)
                    .setSmallIcon(R.drawable.ic_notify)
                    .setColor(0xFF7FD8FF.toInt())
                    .setContentTitle("${n.s.substringBefore(' ')} needs you for ${n.t}")
                    .setContentText((n.why.ifBlank { "The claim stopped on the PC" }) + ". Tap to finish it here.")
                    .setContentIntent(open)
                    .addAction(0, "Finish it", open)
                    .setAutoCancel(true)
                    .build())
            }
        } catch (e: SecurityException) { }
    }
    fun endingSoon(context: Context, list: List<Offer>) = post(context, ENDING, list) { "Last chance: ${it.title}" }

    private fun post(context: Context, channel: String, list: List<Offer>, title: (Offer) -> String) {
        if (list.isEmpty() || !allowed(context)) return
        val nm = NotificationManagerCompat.from(context)
        try {
            if (list.size <= 3) for (o in list) {
                val code = (channel + o.id).hashCode()
                nm.notify(code, NotificationCompat.Builder(context, channel)
                    .setSmallIcon(R.drawable.ic_notify)
                    .setColor(0xFFFF7A1A.toInt())
                    .setContentTitle(title(o))
                    .setContentText(alertBody(listOf(o)) + if (o.store == "Epic Games") ". One tap opens the checkout" else "")
                    .setContentIntent(lootIntent(context, o, code))
                    .addAction(0, "Loot it", lootIntent(context, o, code + 1))
                    .setAutoCancel(true)
                    .build())
            } else nm.notify(channel.hashCode(), NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_notify)
                .setColor(0xFFFF7A1A.toInt())
                .setContentTitle(if (channel == NEW) alertTitle(list) else "${list.size} free games end soon")
                .setContentText(alertBody(list))
                .setStyle(NotificationCompat.BigTextStyle().bigText(alertBody(list)))
                .setContentIntent(openApp(context))
                .addAction(0, "Loot them all", PendingIntent.getActivity(context, channel.hashCode() + 1, StoreActivity.run(context, list), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
                .setAutoCancel(true)
                .build())
        } catch (e: SecurityException) { /* permission taken away meanwhile */ }
    }
}

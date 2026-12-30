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
import io.github.spotlootwin.core.Item
import io.github.spotlootwin.core.Offer
import io.github.spotlootwin.core.alertBody
import io.github.spotlootwin.core.alertTitle
import io.github.spotlootwin.core.isQuiet
import java.time.LocalTime

/** The phone's own alerts, raised by the phone's own check: nothing here waits for the PC. */
object Notify {
    private const val NEW = "new-games"
    private const val ENDING = "ending-soon"
    private const val NEEDS = "needs-you"
    private const val LOOTED = "looted"

    fun channels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(NEW, "New free games", NotificationManager.IMPORTANCE_HIGH).apply { description = "A game just became free to keep" })
        nm.createNotificationChannel(NotificationChannel(NEEDS, "Needs you", NotificationManager.IMPORTANCE_HIGH).apply { description = "A claim stopped at a captcha or a sign-in: one tap opens it here" })
        nm.createNotificationChannel(NotificationChannel(LOOTED, "Looted for you", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "Autopilot took a free game and the store confirmed it" })
        nm.createNotificationChannel(NotificationChannel(ENDING, "Ending soon", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "A free game you have not looted ends within a day" })
    }

    fun allowed(context: Context) = Build.VERSION.SDK_INT < 33 ||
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

    /** Autopilot: the store's library lists these now. */
    fun looted(context: Context, list: List<Item>) {
        if (list.isEmpty()) return
        val text = list.joinToString { it.t }
        show(context, (LOOTED + list[0].id).hashCode(), NotificationCompat.Builder(context, LOOTED)
            .setContentTitle(if (list.size == 1) "Looted: ${list[0].t}" else "Looted ${list.size} games")
            .setContentText((if (list.size == 1) "" else "$text. ") + "In your ${list[0].s} library.")
            .setStyle(NotificationCompat.BigTextStyle().bigText((if (list.size == 1) "" else "$text. ") + "In your ${list[0].s} library."))
            .setContentIntent(openApp(context)))
    }

    /** Autopilot stopped at something only a person can do. One tap opens the page. */
    fun stopped(context: Context, list: List<Pair<Item, Offer>>) {
        if (list.isEmpty()) return
        val (x, o) = list[0]
        val code = (NEEDS + x.id).hashCode()
        val open = PendingIntent.getActivity(context, code, if (list.size == 1) StoreActivity.intent(context, o) else StoreActivity.run(context, list.map { it.second }), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        show(context, code, NotificationCompat.Builder(context, NEEDS)
            .setContentTitle(if (list.size == 1) "Finish ${x.t}" else "Finish ${list.size} ${x.s} games")
            .setContentText(x.note.ifEmpty { "${x.s} needs you" } + ". Tap to finish.")
            .setContentIntent(open).addAction(0, "Finish it", open))
    }

    fun signIn(context: Context, store: String, games: Int) {
        val code = ("signin$store").hashCode()
        val open = PendingIntent.getActivity(context, code, SignInActivity.intent(context, store), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        show(context, code, NotificationCompat.Builder(context, NEEDS)
            .setContentTitle("Sign in to $store")
            .setContentText("Autopilot has ${if (games == 1) "1 game" else "$games games"} to loot there.")
            .setContentIntent(open).addAction(0, "Sign in", open))
    }

    private fun show(context: Context, code: Int, b: NotificationCompat.Builder) {
        if (!allowed(context)) return
        try { NotificationManagerCompat.from(context).notify(code, b.setSmallIcon(R.drawable.ic_notify).setColor(0xFF7FD8FF.toInt()).setAutoCancel(true).setSilent(Local(context).quietNights && isQuiet(LocalTime.now().hour)).build()) } catch (e: SecurityException) { }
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

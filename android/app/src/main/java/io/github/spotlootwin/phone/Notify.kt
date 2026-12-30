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
import io.github.spotlootwin.core.iso
import io.github.spotlootwin.core.tr
import io.github.spotlootwin.core.trText
import java.time.LocalTime

/** The phone's own alerts, raised by the phone's own check: nothing here waits for the PC. */
object Notify {
    private const val NEW = "new-games"
    private const val ENDING = "ending-soon"
    private const val NEEDS = "needs-you"
    private const val LOOTED = "looted"

    fun channels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(NEW, tr("New free games"), NotificationManager.IMPORTANCE_HIGH).apply { description = tr("A game just became free to keep") })
        nm.createNotificationChannel(NotificationChannel(NEEDS, tr("Needs you"), NotificationManager.IMPORTANCE_HIGH).apply { description = tr("A claim stopped at a captcha or a sign-in: one tap opens it here") })
        nm.createNotificationChannel(NotificationChannel(LOOTED, tr("Looted for you"), NotificationManager.IMPORTANCE_DEFAULT).apply { description = tr("Autopilot took a free game and the store confirmed it") })
        nm.createNotificationChannel(NotificationChannel(ENDING, tr("Ending soon"), NotificationManager.IMPORTANCE_DEFAULT).apply { description = tr("A free game you have not looted ends within a day") })
    }

    fun allowed(context: Context) = Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun lootIntent(context: Context, o: Offer, code: Int): PendingIntent =
        PendingIntent.getActivity(context, code, StoreActivity.intent(context, o), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun openApp(context: Context): PendingIntent =
        PendingIntent.getActivity(context, 0, context.packageManager.getLaunchIntentForPackage(context.packageName), PendingIntent.FLAG_IMMUTABLE)

    fun newGames(context: Context, list: List<Offer>) = post(context, NEW, list) { tr("Free now: {0}", it.title) }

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
                    .setContentTitle(tr("{0} needs you for {1}", n.s.substringBefore(' '), n.t))
                    .setContentText((trText(n.why).ifBlank { tr("The claim stopped on the PC") }) + ". " + tr("Tap to finish it here."))
                    .setContentIntent(open)
                    .addAction(0, tr("Finish it"), open)
                    .setAutoCancel(true)
                    .build())
            }
        } catch (e: SecurityException) { }
    }

    /** Autopilot: the store's library lists these now. */
    fun looted(context: Context, list: List<Item>) {
        if (list.isEmpty()) return
        val text = list.joinToString { iso(it.t) }
        show(context, (LOOTED + list[0].id).hashCode(), NotificationCompat.Builder(context, LOOTED)
            .setContentTitle(if (list.size == 1) tr("Looted: {0}", list[0].t) else tr("Looted {0} games", list.size))
            .setContentText((if (list.size == 1) "" else "$text. ") + tr("In your {0} library.", list[0].s))
            .setStyle(NotificationCompat.BigTextStyle().bigText((if (list.size == 1) "" else "$text. ") + tr("In your {0} library.", list[0].s)))
            .setContentIntent(openApp(context)))
    }

    /** Autopilot stopped at something only a person can do. One tap opens the page. */
    fun stopped(context: Context, list: List<Pair<Item, Offer>>) {
        if (list.isEmpty()) return
        val (x, o) = list[0]
        val code = (NEEDS + x.id).hashCode()
        val open = PendingIntent.getActivity(context, code, if (list.size == 1) StoreActivity.intent(context, o) else StoreActivity.run(context, list.map { it.second }), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        show(context, code, NotificationCompat.Builder(context, NEEDS)
            .setContentTitle(if (list.size == 1) tr("Finish {0}", x.t) else tr("Finish {0} {1} games", list.size, x.s))
            .setContentText(trText(x.note).ifEmpty { tr("{0} needs you", x.s) } + ". " + tr("Tap to finish it here."))
            .setContentIntent(open).addAction(0, tr("Finish it"), open))
    }

    fun signIn(context: Context, store: String, games: Int) {
        val code = ("signin$store").hashCode()
        val open = PendingIntent.getActivity(context, code, SignInActivity.intent(context, store), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        show(context, code, NotificationCompat.Builder(context, NEEDS)
            .setContentTitle(tr("Sign in to {0}", store))
            .setContentText(if (games == 1) tr("Autopilot has 1 game to loot there.") else tr("Autopilot has {0} games to loot there.", games))
            .setContentIntent(open).addAction(0, tr("Sign in"), open))
    }

    private fun show(context: Context, code: Int, b: NotificationCompat.Builder) {
        if (!allowed(context)) return
        try { NotificationManagerCompat.from(context).notify(code, b.setSmallIcon(R.drawable.ic_notify).setColor(0xFF7FD8FF.toInt()).setAutoCancel(true).setSilent(Local(context).quietNights && isQuiet(LocalTime.now().hour)).build()) } catch (e: SecurityException) { }
    }

    fun endingSoon(context: Context, list: List<Offer>) = post(context, ENDING, list) { tr("Last chance: {0}", it.title) }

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
                    .setContentText(alertBody(listOf(o)) + if (o.store == "Epic Games") ". " + tr("One tap opens the checkout") else "")
                    .setContentIntent(lootIntent(context, o, code))
                    .addAction(0, tr("Loot it"), lootIntent(context, o, code + 1))
                    .setAutoCancel(true)
                    .build())
            } else nm.notify(channel.hashCode(), NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_notify)
                .setColor(0xFFFF7A1A.toInt())
                .setContentTitle(if (channel == NEW) alertTitle(list) else tr("{0} free games end soon", list.size))
                .setContentText(alertBody(list))
                .setStyle(NotificationCompat.BigTextStyle().bigText(alertBody(list)))
                .setContentIntent(openApp(context))
                .addAction(0, tr("Loot them all"), PendingIntent.getActivity(context, channel.hashCode() + 1, StoreActivity.run(context, list), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
                .setAutoCancel(true)
                .build())
        } catch (e: SecurityException) { /* permission taken away meanwhile */ }
    }
}

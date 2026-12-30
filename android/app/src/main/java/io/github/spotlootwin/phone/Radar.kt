package io.github.spotlootwin.phone

import android.content.Context
import io.github.spotlootwin.core.FEED_URL
import io.github.spotlootwin.core.endingSoon
import io.github.spotlootwin.core.isQuiet
import io.github.spotlootwin.core.parseFeed
import io.github.spotlootwin.core.phoneOffers
import io.github.spotlootwin.core.planAlerts
import java.net.HttpURLConnection
import java.net.URI
import java.time.Instant
import java.time.LocalTime

/**
 * One check, the same from the background job and from the Refresh button: fetch the feed (only if it changed),
 * merge the shared account, then alert about new games and games about to end. Runs on the phone alone.
 */
object Radar {
    fun check(context: Context, alert: Boolean = true): String? {
        val local = Local(context)
        val problem = runCatching { fetchFeed(local) }.exceptionOrNull()?.let { "Could not reach the free-games list" }
        // Merge the account first, so a game looted on the PC does not alert on the phone.
        if (local.syncOn) GoogleSync.sync(context)
        val feed = local.feed() ?: return problem ?: "No free-games list yet"
        val now = Instant.now()
        val claimed = local.account().claimedIds()
        val list = phoneOffers(feed, now, local.prefs())
        // What autopilot is about to loot by itself is not announced: its own notification says how it went.
        Autopilot.readPauses(local)
        val auto = if (alert) Autopilot.plan(local).filter { local.auto().signedIn[it.store] == true }.map { it.id }.toSet() else emptySet()
        // At night nothing is told and nothing is ticked off, so the first check in the morning tells it.
        if (alert && local.quietNights && isQuiet(LocalTime.now().hour)) { FreeWidget.refresh(context); return problem }
        val plan = planAlerts(list, local.seen, claimed)
        local.seen = plan.seen
        if (alert && local.alertsOn) {
            Notify.newGames(context, plan.alert.filter { it.id !in auto })
            val soon = endingSoon(list, now, claimed, local.reminded)
            Notify.endingSoon(context, soon)
            local.reminded = (local.reminded + soon.map { it.id }).intersect(list.map { it.id }.toSet())
            // Handed over by the PC (a captcha, a sign-in): tell once per hand-over.
            val open = local.account().openNeeds()
            val fresh = open.filter { (id, n) -> "$id@${n.u}" !in local.needsTold }
            val byId = feed.offers.associateBy { it.id }
            Notify.needsYou(context, fresh.map { (id, n) -> Triple(id, n, byId[id]) })
            local.needsTold = (local.needsTold + fresh.map { (id, n) -> "$id@${n.u}" }).filter { k -> open.any { (id, n) -> k == "$id@${n.u}" } }.toSet()
        }
        FreeWidget.refresh(context)
        return problem
    }

    private fun fetchFeed(local: Local) {
        val c = URI(FEED_URL).toURL().openConnection() as HttpURLConnection
        c.connectTimeout = 15_000; c.readTimeout = 30_000
        c.setRequestProperty("User-Agent", "SpotLootWin-Android")
        local.feedTag?.let { if (local.feed() != null) c.setRequestProperty("If-None-Match", it) }
        try {
            when (c.responseCode) {
                304 -> {}
                200 -> {
                    val text = c.inputStream.use { it.readBytes().decodeToString() }
                    parseFeed(text)                       // never keep a feed that does not read
                    local.saveFeed(text)
                    local.feedTag = c.getHeaderField("ETag")
                }
                else -> error("feed answered ${c.responseCode}")
            }
            local.feedCheckedAt = System.currentTimeMillis()
        } finally { c.disconnect() }
    }
}

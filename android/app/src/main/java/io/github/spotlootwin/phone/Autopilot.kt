package io.github.spotlootwin.phone

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import io.github.spotlootwin.core.Claim
import io.github.spotlootwin.core.Item
import io.github.spotlootwin.core.Offer
import io.github.spotlootwin.core.RULES_URL
import io.github.spotlootwin.core.lootRun
import io.github.spotlootwin.core.phoneOffers
import io.github.spotlootwin.core.planLoot
import io.github.spotlootwin.core.readPaused
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URI
import java.time.Instant

/**
 * Loots new free games on the phone, with the app closed and the PC off. Runs after each of the phone's own checks
 * (about every 30 minutes) and when the user presses "Loot now". With nothing new to loot it opens no page at all.
 */
object Autopilot {
    private val one = Mutex()
    private const val LONGEST = 5 * 60_000L          // no new game after this; the last one and its library check need up to 3 more: Android stops background work after 10 minutes

    /** What a run would take now. */
    fun plan(local: Local): List<Offer> {
        val feed = local.feed() ?: return emptyList()
        val now = Instant.now(); val account = local.account()
        return planLoot(phoneOffers(feed, now, local.prefs().copy(includePc = true)), now, local.auto(), account.claimedIds(), account.storesOff(), local.paused)
    }

    /** The shared pause switch, read before every plan. Without an answer the last one stands. */
    fun readPauses(local: Local) {
        if (local.auto().on.isEmpty()) return
        runCatching {
            val c = URI(RULES_URL).toURL().openConnection() as HttpURLConnection
            c.connectTimeout = 10_000; c.readTimeout = 10_000
            try { if (c.responseCode == 200) local.paused = readPaused(c.inputStream.use { it.readBytes().decodeToString() }) } finally { c.disconnect() }
        }
    }

    suspend fun run(context: Context, tick: Long = 750) = one.withLock {
        val local = Local(context)
        val todo = plan(local)
        if (todo.isEmpty()) return@withLock
        val byId = todo.associateBy { it.id }
        val page = OffscreenPage(context)
        try {
            lootRun(page, todo, local.auto(), System::currentTimeMillis, System.currentTimeMillis() + LONGEST, keep = { s, items ->
                // Only what the run learnt: a store switched off meanwhile stays off.
                local.updateAuto { it.copy(signedIn = it.signedIn + s.signedIn, tried = s.tried, runs = s.runs) }
                done(context, local, items, byId)
            }, tick = tick)
        } finally { withContext(NonCancellable + Dispatchers.Main) { page.close() } }
    }

    private fun done(context: Context, local: Local, items: List<Item>, byId: Map<String, Offer>) {
        val now = System.currentTimeMillis()
        val mine = items.filter { it.r == "looted" || it.r == "already" }
        if (mine.isNotEmpty()) {
            local.update { a -> mine.fold(a) { acc, x -> val o = byId.getValue(x.id)
                acc.withClaim(x.id, Claim(t = x.t, s = x.s, p = o.price ?: 0.0, c = o.cur ?: "€", at = now, u = now, by = local.deviceId, confirmed = true)).withNeedDone(x.id, now) } }
            if (local.syncOn) CheckWorker.syncSoon(context)
        }
        FreeWidget.refresh(context)
        Notify.looted(context, items.filter { it.r == "looted" })
        Notify.stopped(context, items.filter { it.r == "needs-you" }.map { it to byId.getValue(it.id) })
        for (store in items.filter { it.r == "signed-out" }.map { it.s }.distinct()) {
            if (now - (local.auto().askedAt[store] ?: 0) < 24 * 3_600_000L) continue
            local.updateAuto { it.copy(askedAt = it.askedAt + (store to now)) }
            Notify.signIn(context, store, items.count { it.s == store })
        }
    }
}

/** "Loot now", and a run straight after a sign-in. */
class LootWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        Radar.check(applicationContext, alert = false)
        Autopilot.run(applicationContext)
        Result.success()
    }
}

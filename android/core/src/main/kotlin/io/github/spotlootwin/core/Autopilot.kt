package io.github.spotlootwin.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import java.time.Instant

/**
 * Autopilot on the phone: loots new free games by itself, with the app closed and the PC off, on the stores where the
 * user switched it on after reading that store's rule. The same rules as on the PC (desktop/autopilot.js):
 * Steam never, a checkout is ordered only when its total reads 0, a captcha is never answered but handed to the user,
 * and a game counts as looted only once the store's own library lists it.
 *
 * Everything here is plain Kotlin. The Android side hands in a [StorePage] (a browser page signed in to the stores).
 */
@Serializable
data class AutoState(
    /** Stores switched on, and when the user agreed to each store's rule. */
    val on: Set<String> = emptySet(),
    val agreed: Map<String, Long> = emptyMap(),
    /** Stores where the last look found a sign-in, or found none. */
    val signedIn: Map<String, Boolean> = emptyMap(),
    val signedInAt: Map<String, Long> = emptyMap(),
    /** The last "please sign in" alert per store, so it does not repeat every half hour. */
    val askedAt: Map<String, Long> = emptyMap(),
    val tried: Map<String, Try> = emptyMap(),
    val runs: List<Report> = emptyList(),
) {
    fun withStore(store: String, isOn: Boolean, now: Long): AutoState = when {
        store !in AUTO_STORES -> this
        isOn -> copy(on = on + store, agreed = agreed + (store to now))
        else -> copy(on = on - store)
    }
    fun signedIn(store: String, now: Long): AutoState = copy(signedIn = signedIn + (store to true), signedInAt = signedInAt + (store to now), askedAt = askedAt - store)
}

@Serializable data class Try(val r: String, val at: Long, val soon: Boolean = false)
@Serializable data class Report(val at: Long, val items: List<Item>)
/** One game of a run. r: looted, already, pressed, needs-you, signed-out, ended, failed (see desktop/claimers.js). */
@Serializable data class Item(val id: String, val t: String, val s: String, val r: String, val note: String = "", val soon: Boolean = false)

val AUTO_STORES = listOf("Epic Games", "GOG", "itch.io")
private const val HOUR = 3_600_000L
private const val SOON = 2 * HOUR
private val RETRY = mapOf("pressed" to 20 * HOUR, "needs-you" to 20 * HOUR, "failed" to SOON, "signed-out" to 6 * HOUR, "ended" to 7 * 24 * HOUR)
private val DEMO = Regex("\\b(demo|démo|demoversion|prolog|prologue|prólogo|prologo|prelude|playable teaser|teaser|first chapter|chapter (1|one)|trial version)\\b", RegexOption.IGNORE_CASE)

/** The games a run should take now: live whole PC games on a switched-on store, not looted, not tried a moment ago. */
fun planLoot(offers: List<Offer>, now: Instant, state: AutoState, claimed: Set<String>, off: Set<String> = emptySet(), paused: Set<String> = emptySet()): List<Offer> {
    val ms = now.toEpochMilli()
    return offers.filter { o ->
        o.store in AUTO_STORES && o.store in state.on && o.store !in off && o.store !in paused && o.id !in claimed &&
            o.isLive(now) && o.platform == "PC" && o.kind == "game" && o.trust == "official" && !o.trial && !o.always && o.needs == null &&
            !DEMO.containsMatchIn(o.title) && (o.from == null || ms - o.from.toEpochMilli() < (if (o.to != null) 90 else 30) * 24 * HOUR) &&
            state.tried[o.id].let { t ->
                t == null || (t.r == "signed-out" && (state.signedInAt[o.store] ?: 0) > t.at) ||
                    ms - t.at >= (if (t.soon) SOON else RETRY[t.r] ?: Long.MAX_VALUE)
            }
    }.sortedBy { it.msLeft(now) }
}

private val ROMAN = mapOf("ii" to 2, "iii" to 3, "iv" to 4, "vi" to 6, "vii" to 7, "viii" to 8, "ix" to 9, "xi" to 11, "xii" to 12, "xiii" to 13, "xiv" to 14, "xv" to 15, "xvi" to 16)
/** A title with the differences between two lists taken out: the same rule as nameKey in extension/claims.js. */
fun nameKey(t: String): String = t.lowercase().replace("&", " and ").replace(Regex("[^a-z0-9 ]"), "").replace(Regex(" +"), " ").trim()
    .replace(Regex("\\b(ii|iii|iv|vi|vii|viii|ix|xi|xii|xiii|xiv|xv|xvi)\\b")) { ROMAN[it.value].toString() }
private fun itchPage(u: String): String = Regex("^https://([a-z0-9-]+\\.itch\\.io/[a-z0-9_-]+)", RegexOption.IGNORE_CASE).find(u)?.groupValues?.get(1)?.lowercase() ?: ""

/** One game in a store's library. */
data class Owned(val title: String, val link: String = "", val ns: String = "", val offer: String = "")
fun ownedIn(lib: List<Owned>, o: Offer): Boolean {
    val k = nameKey(o.title); val at = itchPage(o.url)
    return lib.any { g ->
        (k.isNotEmpty() && nameKey(g.title) == k) || (at.isNotEmpty() && itchPage(g.link) == at) ||
            (o.epicNs != null && g.ns.equals(o.epicNs, true) && g.offer.equals(o.epicId, true))
    }
}

/**
 * One run over [todo]. Store by store: read the library (games already there are not touched), claim, read the library
 * again. [keep] is called after every store, so nothing is forgotten if Android stops the run half way. No new game is
 * started after [until].
 */
suspend fun lootRun(page: StorePage, todo: List<Offer>, start: AutoState, now: () -> Long, until: Long, keep: (AutoState, List<Item>) -> Unit, tick: Long = 750): AutoState {
    var state = start
    val at = now()
    val all = mutableListOf<Item>()
    val stores = Stores(page, tick)
    for ((store, games) in todo.groupBy { it.store }) {
        if (now() >= until) break
        fun item(o: Offer, s: Step) = Item(o.id, o.title, o.store, s.r, s.note, s.soon)
        val before = stores.library(store, full = true)
        val items = mutableListOf<Item>()
        when (before) {
            is Library.SignedOut -> games.mapTo(items) { item(it, Step("signed-out")) }
            is Library.Unread -> games.mapTo(items) { item(it, Step("failed", "$store did not open", soon = true)) }
            is Library.Games -> {
                val (mine, left) = games.partition { ownedIn(before.list, it) }
                mine.mapTo(items) { item(it, Step("already")) }
                val did = stores.claim(store, left) { now() >= until }
                // The store has the last word, also when its page never said thank you after the order.
                val after = if (did.values.any { it.r == "pressed" || it.r == "already" || it.ordered }) stores.library(store, full = false) else null
                for ((o, s) in did) {
                    val got = after is Library.Games && ownedIn(after.list, o)
                    items += item(o, when {
                        got -> Step(if (s.r == "already") "already" else "looted")
                        store == "GOG" && s.r == "pressed" && after is Library.Games -> Step("needs-you", "GOG's giveaway was a different game: open this one yourself")
                        store == "GOG" && s.r == "already" && after is Library.Games -> Step("needs-you", "GOG's giveaway is yours already, and this is a different game: open it yourself")
                        s.r == "pressed" -> Step("pressed", "$store took the order; it is not in your library list yet")
                        s.r == "already" -> Step("pressed", "$store says it is yours; it is not in your library list yet")
                        else -> s
                    })
                }
            }
        }
        all += items
        state = state.copy(
            signedIn = if (before is Library.Unread) state.signedIn else state.signedIn + (store to (before is Library.Games && items.none { it.r == "signed-out" })),
            tried = (state.tried + items.associate { it.id to Try(it.r, at, it.soon) }).filterValues { at - it.at < 60 * 24 * HOUR },
            runs = (listOf(Report(at, all.toList())) + state.runs.filter { it.at != at }).take(20),
        )
        keep(state, items)
    }
    return state
}

/** The shared pause switch (autopilot-rules.json in the repository): stores nobody's autopilot should claim on for now. */
fun readPaused(text: String): Set<String> =
    runCatching { (kotlinx.serialization.json.Json.parseToJsonElement(text) as JsonObject)["paused"].let { (it as? JsonObject)?.keys.orEmpty() } }.getOrDefault(emptySet())
const val RULES_URL = "https://raw.githubusercontent.com/SpotLootWin/spotlootwin/main/autopilot-rules.json"

fun readAuto(text: String): AutoState = accountJson.decodeFromString(AutoState.serializer(), text).let { it.copy(on = it.on.intersect(AUTO_STORES.toSet())) }
fun writeAuto(s: AutoState): String = accountJson.encodeToString(AutoState.serializer(), s)

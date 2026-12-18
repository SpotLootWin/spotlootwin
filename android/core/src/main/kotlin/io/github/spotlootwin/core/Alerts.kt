package io.github.spotlootwin.core

import java.time.Duration
import java.time.Instant

/** What the phone shows and alerts about. Defaults match the PC app: whole games, no third-party key sites. */
data class PhonePrefs(
    /** PC games can be looted from the phone too: the claim lands in the store account, ready on the PC later. */
    val includePc: Boolean = true,
    val includeAndroid: Boolean = true,
    val includeLoot: Boolean = false,
    val includeTrials: Boolean = false,
    val includeThirdParty: Boolean = false,
    /** Stores switched off (shared with the PC through the account file). */
    val storesOff: Set<String> = emptySet(),
)

/** Live offers for this phone, best first: ending soonest, then by price (bigger saving first). */
fun phoneOffers(feed: Feed, now: Instant, prefs: PhonePrefs): List<Offer> = feed.offers.filter { o ->
    o.isLive(now) &&
        (o.platform == "PC" && prefs.includePc || o.platform == "Android" && prefs.includeAndroid) &&
        (o.kind == "game" || o.kind == "loot" && prefs.includeLoot) &&
        (!o.trial || prefs.includeTrials) &&
        (o.trust != "third" || prefs.includeThirdParty) &&
        o.store !in prefs.storesOff
}.sortedWith(compareBy<Offer> { it.msLeft(now) }.thenByDescending { it.price ?: 0.0 })

/**
 * New-game alerts. [seen] is every offer id already alerted about. The first run alerts about nothing (it only
 * learns what is already there), so installing the app does not set off a burst of notifications.
 */
data class AlertPlan(val alert: List<Offer>, val seen: Set<String>)

fun planAlerts(current: List<Offer>, seen: Set<String>?, claimed: Set<String>): AlertPlan {
    val ids = current.map { it.id }.toSet()
    if (seen == null) return AlertPlan(emptyList(), ids)
    val fresh = current.filter { it.id !in seen && it.id !in claimed }
    // Forget ids that left the feed, so the set does not grow for ever; an offer that comes back alerts again.
    return AlertPlan(fresh, seen.intersect(ids) + ids)
}

/** Offers the user has not looted that end within [within]: one reminder each. */
fun endingSoon(current: List<Offer>, now: Instant, claimed: Set<String>, reminded: Set<String>, within: Duration = Duration.ofHours(20)): List<Offer> =
    current.filter { it.id !in claimed && it.id !in reminded && it.to != null && it.msLeft(now) in 1..within.toMillis() }

fun alertTitle(list: List<Offer>): String = when (list.size) {
    0 -> ""
    1 -> "Free now: ${list[0].title}"
    else -> "${list.size} new free games"
}

fun alertBody(list: List<Offer>): String = when (list.size) {
    0 -> ""
    1 -> "${list[0].store}" + (list[0].price?.takeIf { it > 0 }?.let { " · worth ${list[0].cur ?: "€"}${"%.2f".format(it)}" } ?: "")
    else -> list.take(4).joinToString(", ") { "${it.title} (${it.store})" } + if (list.size > 4) ", and more" else ""
}

package io.github.spotlootwin.core

import java.time.Instant

enum class SortBy(val label: String) { ENDING("Ending soon"), NEWEST("Newest"), WORTH("Highest price"), RATING("Best rated") }

/** What the user narrowed the list to. */
data class Browse(val query: String = "", val store: String? = null, val genre: String? = null, val sort: SortBy = SortBy.ENDING) {
    val narrowed: Boolean get() = query.isNotBlank() || store != null || genre != null
}

/** [list] comes ending soonest first; games without the sorted-by fact go last, in that order. */
fun browse(list: List<Offer>, b: Browse): List<Offer> {
    val words = nameKey(b.query).split(" ").filter { it.isNotEmpty() }
    val found = list.filter { o ->
        (b.store == null || o.store == b.store) && (b.genre == null || b.genre in o.genres) &&
            nameKey(o.title + " " + o.store + " " + (o.developer ?: "")).let { k -> words.all { it in k } } && (b.query.isBlank() || words.isNotEmpty())
    }
    return when (b.sort) {
        SortBy.ENDING -> found
        SortBy.NEWEST -> found.sortedByDescending { it.from ?: Instant.EPOCH }
        SortBy.WORTH -> found.sortedByDescending { it.price ?: 0.0 }
        SortBy.RATING -> found.sortedByDescending { it.rating ?: 0 }
    }
}

/** Announced but not free yet, soonest first. The feed's own list, plus offers whose start is still ahead. */
fun comingNext(feed: Feed, now: Instant, prefs: PhonePrefs): List<Offer> = (feed.upcoming + feed.offers).distinctBy { it.id }.filter { o ->
    o.from != null && o.from.isAfter(now) && o.kind == "game" && (o.platform == "PC" && prefs.includePc || o.platform == "Android" && prefs.includeAndroid) &&
        (o.needs == null || prefs.includeNeeds) && o.trust != "third" && o.store !in prefs.storesOff && o.id !in prefs.hidden
}.sortedBy { it.from }

data class Stats(val games: Int, val worth: String, val thisMonth: Int, val stores: List<Pair<String, Int>>)
fun lootStats(claims: Collection<Claim>, monthStart: Long): Stats {
    val l = claims.filter { !it.gone }
    val worth = l.filter { it.p > 0 }.groupBy { it.c }.entries.sortedByDescending { e -> e.value.sumOf { it.p } }
        .joinToString(" + ") { (cur, g) -> cur + "%.2f".format(java.util.Locale.ROOT, g.sumOf { it.p }) }
    return Stats(l.size, worth, l.count { it.at >= monthStart }, l.groupingBy { it.s }.eachCount().toList().sortedByDescending { it.second })
}

/** Quiet hours run over midnight: 23:00 to 08:00. */
fun isQuiet(hour: Int): Boolean = hour >= 23 || hour < 8

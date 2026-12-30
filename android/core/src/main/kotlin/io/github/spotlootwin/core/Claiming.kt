package io.github.spotlootwin.core

/**
 * Making a claim as short as possible for a person. The app opens the store's own page and the person presses the
 * store's own button (and answers a captcha if the store shows one); the app never presses or answers anything.
 * What the app can do is pick the shortest page, and read the page afterwards to see that the store took it.
 */

/** Epic's checkout for up to 10 free games at once, the address its cart uses: one "Place order" claims them all. */
fun epicCheckoutUrl(list: List<Offer>): String? {
    val offers = list.filter { it.store == "Epic Games" && it.epicNs != null && it.epicId != null }.take(10)
    if (offers.isEmpty()) return null
    return "https://store.epicgames.com/purchase?" + offers.joinToString("&") { "offers=1-${it.epicNs}-${it.epicId}" } + "&showNavigation=true"
}

/** The page to open for one game: Epic's checkout straight away when the feed has the ids, else the offer's page. */
fun claimUrl(o: Offer): String = epicCheckoutUrl(listOf(o)) ?: o.url

/** One stop of a loot run: a page and the games it claims (several for Epic's shared checkout). */
data class RunStop(val url: String, val games: List<Offer>) {
    val title: String get() = if (games.size == 1) games[0].title else tr("{0} {1} games in one checkout", games.size, games[0].store)
    val store: String get() = games[0].store
}

/** A loot run: all Epic games with ids share one checkout (fewer orders, fewer captchas), then one stop per game. */
fun planRun(list: List<Offer>): List<RunStop> {
    val epic = list.filter { it.store == "Epic Games" && it.epicNs != null && it.epicId != null }.take(10)
    val stops = mutableListOf<RunStop>()
    if (epic.size > 1) stops += RunStop(epicCheckoutUrl(epic)!!, epic)
    for (o in list) if (epic.size <= 1 || o !in epic) stops += RunStop(claimUrl(o), listOf(o))
    return stops
}

/** What a store's page says after the person pressed its button. */
enum class PageSays { NOTHING, CAPTCHA, TOOK_IT }

private val TOOK = mapOf(
    "Epic Games" to Regex("thanks for your order|order (is )?confirmed|you (already )?own this|in library", RegexOption.IGNORE_CASE),
    "GOG" to Regex("(added|is) (to|in) your library|thank you for (claiming|getting)|giveaway (claimed|is yours)|already (in|own)", RegexOption.IGNORE_CASE),
    "Steam" to Regex("(has been|was) (added|activated) (to|on) your (account|steam library)|product activation|in library|already in your steam library", RegexOption.IGNORE_CASE),
    "itch.io" to Regex("you own this|claimed|in your library", RegexOption.IGNORE_CASE),
    "Amazon Prime" to Regex("(you've|you have) (already )?claimed|claimed on", RegexOption.IGNORE_CASE),
)
private val ANY = Regex("(added|is) (to|in) your library|thanks for your order|you (already )?own (this|it)", RegexOption.IGNORE_CASE)
private val CAPTCHA = Regex("hcaptcha|captcha|verify you are (a )?human|are you a robot|security check", RegexOption.IGNORE_CASE)

/**
 * Reads a store page's text (and whether it shows a challenge frame) to tell the user what is going on:
 * a check only they can answer, or that the store took the claim. Plain text matching, store by store.
 */
fun readPage(store: String, text: String, challengeFrame: Boolean): PageSays {
    val t = text.take(20_000)
    if ((TOOK[store] ?: ANY).containsMatchIn(t)) return PageSays.TOOK_IT
    if (challengeFrame || CAPTCHA.containsMatchIn(t)) return PageSays.CAPTCHA
    return PageSays.NOTHING
}

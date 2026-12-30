package io.github.spotlootwin.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import java.time.Instant

/** The public feed the PC app reads too: feed.json on the repository's main branch, rebuilt about every hour and at the stores' release hours. */
const val FEED_URL = "https://raw.githubusercontent.com/SpotLootWin/spotlootwin/main/feed.json"

/** One offer from the feed. Only the fields the phone uses; the rest of the feed is ignored. */
data class Offer(
    val id: String,
    val title: String,
    val store: String,
    val platform: String,
    val kind: String,
    val url: String,
    val from: Instant?,
    val to: Instant?,
    val price: Double?,
    val cur: String?,
    val img: String?,
    val desc: String?,
    val trust: String,
    val trial: Boolean,
    val genres: List<String>,
    /** Epic's namespace and offer id, when the feed has them: enough for a direct checkout. */
    val epicNs: String? = null,
    val epicId: String? = null,
    /** What it takes besides the store account ("Needs Prime"), and offers that are free for good (nothing to hurry for). */
    val needs: String? = null,
    val always: Boolean = false,
    /** For the game's own page. */
    val shots: List<String> = emptyList(),
    val developer: String? = null,
    val released: String? = null,
    val modes: String? = null,
    val rating: Int? = null,
    val ratingFrom: String? = null,
) {
    fun msLeft(now: Instant): Long = to?.let { it.toEpochMilli() - now.toEpochMilli() } ?: Long.MAX_VALUE
    fun isLive(now: Instant): Boolean = msLeft(now) > 0 && (from == null || !from.isAfter(now))
}

data class Feed(val updatedAt: Instant?, val offers: List<Offer>, val upcoming: List<Offer> = emptyList())

private val json = Json { ignoreUnknownKeys = true; isLenient = true }
private val HEX32 = Regex("^[0-9a-fA-F]{32}$")
private val SAFE_URL = Regex("^https://[^\\s]+$", RegexOption.IGNORE_CASE)

private fun JsonObject.str(k: String): String? = (this[k] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
private fun JsonObject.num(k: String): Double? = (this[k] as? JsonPrimitive)?.doubleOrNull
private fun time(s: String?): Instant? = s?.let { runCatching { Instant.parse(it) }.getOrNull() }

/**
 * Reads feed.json. A broken offer is skipped, never the whole feed; an offer whose link is not https is dropped,
 * because the phone opens these links in its own browser with the user's store sign-ins.
 */
fun parseFeed(text: String): Feed {
    val root = json.parseToJsonElement(text) as? JsonObject ?: error("feed is not a JSON object")
    val status = root["status"] as? JsonObject
    fun read(key: String) = (root[key] as? JsonArray).orEmpty().mapNotNull { el ->
        val o = el as? JsonObject ?: return@mapNotNull null
        val id = o.str("id") ?: return@mapNotNull null
        val title = o.str("title") ?: return@mapNotNull null
        val url = o.str("url")?.takeIf { SAFE_URL.matches(it) } ?: return@mapNotNull null
        Offer(
            id = id, title = title, url = url,
            store = o.str("store") ?: "Other",
            platform = o.str("platform") ?: "PC",
            kind = o.str("kind") ?: "game",
            from = time(o.str("from")), to = time(o.str("to")),
            price = o.num("price"), cur = o.str("cur"),
            img = o.str("img")?.takeIf { SAFE_URL.matches(it) },
            desc = o.str("desc"),
            trust = o.str("trust") ?: "official",
            trial = o.str("duration") == "trial",
            genres = (o["genres"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
            epicNs = (o["epic"] as? JsonObject)?.str("ns")?.takeIf { HEX32.matches(it) },
            epicId = (o["epic"] as? JsonObject)?.str("id")?.takeIf { HEX32.matches(it) },
            needs = o.str("needs"),
            always = o.str("duration") == "always",
            shots = (o["shots"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.takeIf { u -> SAFE_URL.matches(u) } }.take(8),
            developer = o.str("developer"), released = o.str("released"), modes = o.str("modes"),
            rating = o.num("rating")?.toInt()?.takeIf { it in 1..100 }, ratingFrom = o.str("ratingFrom"),
        )
    }
    return Feed(time(status?.str("updatedAt")), read("offers"), read("upcoming"))
}

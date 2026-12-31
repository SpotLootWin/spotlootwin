package io.github.spotlootwin.core

import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import java.net.URI

/** A browser page the app drives. It holds the store sign-ins the user made inside SpotLootWin. */
interface StorePage {
    suspend fun open(url: String)
    /** Runs a script in the page and gives its value, or null when the page did not answer. */
    suspend fun js(code: String): JsonElement?
}

/** What one step answered. The words are the same as in desktop/claimers.js. */
data class Step(val r: String, val note: String = "", val soon: Boolean = false, val ordered: Boolean = false)

sealed interface Library {
    data class Games(val list: List<Owned>) : Library
    data object SignedOut : Library
    data object Unread : Library
}

/** The page scripts and store rules, written from desktop/claimers.js by scripts/phone-steps.mjs. */
object StoreSteps {
    private val root by lazy { Json.parseToJsonElement(StoreSteps::class.java.getResource("/store-steps.json")!!.readText()) as JsonObject }
    fun js(name: String): String = ((root["js"] as JsonObject)[name] as JsonPrimitive).content
    fun rule(store: String): String = ((root["rules"] as JsonObject)[store] as? JsonPrimitive)?.contentOrNull ?: ""
}

private fun JsonElement?.obj() = this as? JsonObject
private fun JsonObject.s(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull ?: ""
private fun JsonObject.b(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull == true
private fun JsonElement?.yes() = (this as? JsonPrimitive)?.booleanOrNull == true
private fun quoted(s: String) = JsonPrimitive(s).toString()

/** Where a store's sign-in starts, and the page only a signed-in user gets. */
fun signInUrl(store: String): String = when (store) {
    "Epic Games" -> "https://www.epicgames.com/id/login?redirectUrl=" + java.net.URLEncoder.encode(EPIC_ACCOUNT, "UTF-8")
    // GOG's own form (the shop's page puts a cookie notice over it)
    "GOG" -> "https://login.gog.com/auth?client_id=46755278331571209&response_type=code&redirect_uri=https%3A%2F%2Fwww.gog.com%2Fon_login_success%3FreturnTo%3D%2Fen"
    else -> "https://itch.io/login"
}

/** The store's own page for getting a password by email, for an account made with Google (as desktop/signin-help.js), or null. */
fun passwordUrl(store: String): String? = when (store) {
    "Epic Games" -> "https://www.epicgames.com/id/login/forgot-password"
    "GOG" -> "https://login.gog.com/password/request"
    else -> null
}

/** Google's sign-in page: Google turns it away inside apps, so it is never opened. */
fun isGoogleSignIn(url: String): Boolean = url.startsWith("https://accounts.google.com/")
private const val EPIC_ACCOUNT = "https://accounts.epicgames.com/account/transactions"
private const val EPIC_ORDERS = "https://accounts.epicgames.com/account/v2/payment/ajaxGetOrderHistory?sortDir=DESC&sortBy=DATE&locale=en-US"
private const val GOG_USER = "https://www.gog.com/userData.json"
private const val ITCH_LIST = "https://itch.io/my-purchases"

/** Epic's checkout address for one game, out of the checkout frame its own page opened. */
fun checkoutFrom(frame: String): String? {
    if (!frame.startsWith("https://store.epicgames.com/")) return null
    // Epic's checkout since late 2026 names the order by a token instead of the offers: it is opened as it is.
    if (frame.startsWith("https://store.epicgames.com/checkout?")) return frame
    val m = Regex("offers=(1-[0-9a-f]{32}-[0-9a-f]{32})(?![0-9a-f])", RegexOption.IGNORE_CASE).findAll(frame).map { it.groupValues[1] }.distinct().toList()
    return if (m.size == 1) "https://store.epicgames.com/purchase?offers=${m[0]}&showNavigation=true" else null
}

/** GOG's answer at its one giveaway address: {} when claimed, or a message. The same reading as gogResult on the PC. */
fun gogAnswer(status: Int, body: String): Step {
    if (status == 401 || status == 403) return Step("signed-out")
    val j = runCatching { Json.parseToJsonElement(body.trim()) }.getOrNull().obj()
    if (j != null && j.isEmpty() && status in 200..299) return Step("pressed")
    val msg = j?.let { it.s("message").ifEmpty { it.s("error") } } ?: ""
    fun says(re: String) = Regex(re, RegexOption.IGNORE_CASE).containsMatchIn(msg)
    return when {
        says("already") -> Step("already")
        says("unauthori[sz]ed|log ?in|sign ?in") -> Step("signed-out")
        says("ended|no (active )?giveaway|not found") || status == 404 -> Step("ended", "GOG has no giveaway running for this game")
        status in 200..299 && msg.isEmpty() -> Step("needs-you", "GOG answered in a way SpotLootWin does not know")
        else -> Step("failed", if (msg.isNotEmpty()) "GOG said: ${msg.take(120)}" else "GOG answered $status")
    }
}

/** itch.io's purchases page, read like the PC app reads it. */
fun itchGames(html: String): List<Owned> = html.split(Regex("class=\"game_cell\\b")).drop(1).mapNotNull { c ->
    val t = (Regex("class=\"[^\"]*\\bgame_title\\b[^\"]*\"[^>]*>\\s*<a[^>]*>([^<]+)<").find(c) ?: Regex("class=\"title game_link\"[^>]*>([^<]+)<").find(c))?.groupValues?.get(1) ?: return@mapNotNull null
    val link = Regex("href=\"(https://[^\"/]+\\.itch\\.io/[^\"/]+)").find(c)?.groupValues?.get(1) ?: ""
    Owned(t.replace("&amp;", "&").replace(Regex("&#0?39;|&apos;"), "'").replace("&quot;", "\"").trim(), link)
}

class Stores(private val page: StorePage, private val tick: Long = 750) {
    private data class Got(val status: Int, val url: String, val text: String)
    private data class Here(val host: String, val path: String)

    private suspend fun here(): Here? = page.js("({h:location.hostname,p:location.pathname,r:document.readyState})").obj()?.takeIf { it.s("r") != "loading" }?.let { Here(it.s("h"), it.s("p")) }

    /** A request from the open page itself, with its sign-in, as the store's own pages make them. */
    private suspend fun get(url: String): Got? {
        page.js("(()=>{window.__slwGot=null;fetch(${quoted(url)},{credentials:'include',cache:'no-store',headers:{Accept:'application/json, text/html'}}).then(async r=>{window.__slwGot={s:r.status,u:r.url,t:await r.text()}}).catch(()=>{window.__slwGot={s:0,u:'',t:''}});return true})()") ?: return null
        repeat(40) {
            delay(tick / 2)
            val g = page.js("window.__slwGot").obj()
            if (g != null) return (g["s"] as? JsonPrimitive)?.intOrNull?.takeIf { it > 0 }?.let { Got(it, g.s("u"), g.s("t")) }
        }
        return null
    }

    /** Is the store signed in, judged on the page open right now? null: cannot tell here. Used by the sign-in screen. */
    suspend fun signedInHere(store: String): Boolean? {
        val h = here() ?: return null
        return when (store) {
            "Epic Games" -> if (h.host == "accounts.epicgames.com") epicOrders(1) != null else null
            "GOG" -> if (h.host == "www.gog.com") get(GOG_USER)?.let { runCatching { Json.parseToJsonElement(it.text) }.getOrNull().obj()?.b("isLoggedIn") } else null
            else -> if (h.host == "itch.io" && !LOGIN.containsMatchIn(h.path)) get(ITCH_LIST)?.let { it.status == 200 && !LOGIN.containsMatchIn(it.url) } else null
        }
    }

    // Android ends background work after 10 minutes, so no page may hold a run up for long.
    suspend fun library(store: String, full: Boolean): Library = withTimeoutOrNull(75_000) {
        when (store) {
            "Epic Games" -> epicLibrary(if (full) 60 else 2)
            "GOG" -> gogLibrary()
            else -> itchLibrary(if (full) 60 else 2)
        }
    } ?: Library.Unread
    /** Too slow: it may have been ordered, so the library is asked afterwards. */
    private suspend fun step(store: String, run: suspend () -> Step): Step = withTimeoutOrNull(90_000) { run() } ?: Step("failed", "$store took too long", soon = true, ordered = true)

    /** One answer per game. [late] says when to stop starting new ones; those games are left out and wait for the next run. */
    suspend fun claim(store: String, games: List<Offer>, late: () -> Boolean): Map<Offer, Step> {
        val out = linkedMapOf<Offer, Step>()
        if (games.isEmpty()) return out
        if (store == "GOG") { val s = step(store) { gogClaim() }; games.associateWithTo(out) { s }; return out }
        val single = games.toMutableList()
        if (store == "Epic Games") {
            // All of Epic's games with offer ids share one checkout: one order, one captcha at most.
            val batch = games.filter { it.epicNs != null && it.epicId != null }.take(10)
            if (batch.size > 1) {
                val s = step(store) { epicCheckout(epicCheckoutUrl(batch)!!) }
                if (s.ordered || s.r in setOf("pressed", "signed-out") || s.captcha()) { batch.associateWithTo(out) { s }; single.removeAll(batch) }
                if (s.r == "signed-out" || s.captcha()) { single.associateWithTo(out) { left(s) }; return out }
            }
        }
        for ((i, o) in single.withIndex()) {
            if (late()) break
            val s = step(store) { if (store == "Epic Games") epicCheckoutUrl(listOf(o))?.let { epicCheckout(it) } ?: epicPage(o.url) else itch(o.url) }
            out[o] = s
            // Signed out, or the store asks for captchas: leave its other games alone, do not keep knocking.
            if (s.r == "signed-out" || s.captcha()) { single.drop(i + 1).associateWithTo(out) { left(s) }; break }
        }
        return out
    }
    private fun Step.captcha() = r == "needs-you" && note.contains("captcha")
    private fun left(s: Step) = if (s.captcha()) Step("needs-you", "Left for you after a captcha") else Step(s.r, s.note)

    // ---- Epic ----
    private suspend fun epicOrders(pages: Int): List<Owned>? {
        val out = mutableListOf<Owned>(); var token = ""
        repeat(pages) {
            val d = get(EPIC_ORDERS + if (token.isEmpty()) "" else "&nextPageToken=" + java.net.URLEncoder.encode(token, "UTF-8"))?.takeIf { it.status == 200 }
                ?.let { runCatching { Json.parseToJsonElement(it.text) }.getOrNull().obj() } ?: return null
            val orders = d["orders"] as? JsonArray ?: return null
            for (o in orders) for (i in (o.obj()?.get("items") as? JsonArray).orEmpty()) i.obj()?.let { out += Owned(it.s("description"), "", it.s("namespace"), it.s("offerId")) }
            val next = d.s("nextPageToken")
            if (next.isEmpty() || next == token) return out
            token = next
        }
        return out
    }
    /** Opened through Epic's own sign-in address: a good account sign-in is passed straight on, otherwise its form stays. */
    private suspend fun epicLibrary(pages: Int): Library {
        page.open(signInUrl("Epic Games"))
        var form = 0; var refused = 0
        repeat(LOOKS) {
            delay(tick)
            val h = here() ?: return@repeat
            if (h.host == "accounts.epicgames.com") {
                epicOrders(pages)?.let { return Library.Games(it) }
                if (++refused >= 3) return Library.Unread
            } else if (h.host.endsWith("epicgames.com") && h.path.startsWith("/id/") && ++form >= LOGIN_LOOKS) return Library.SignedOut
        }
        return Library.Unread
    }

    /** Epic's checkout. "Place order" is pressed by the shared script, once, and only when the total reads 0. */
    private suspend fun epicCheckout(url: String): Step {
        page.open(url)
        val js = StoreSteps.js("epicCheckout")
        var ordered = false; var seen = false; var paid = 0; var login = 0; var gone = 0
        repeat(LOOKS) {
            delay(tick)
            val c = page.js(js).obj() ?: return@repeat
            // Epic closes the checkout without a word when the order is done; the library read that follows confirms it.
            if (ordered && !c.b("order") && !c.b("captcha") && !c.b("pin") && !c.b("error")) { if (++gone >= 6) return Step("pressed", ordered = true) } else gone = 0
            if (c.s("clicked") == "order") ordered = true
            if (c.b("order")) seen = true
            when {
                c.b("login") -> if (++login >= LOGIN_LOOKS) return Step("signed-out", ordered = ordered)
                c.b("captcha") -> return Step("needs-you", "Epic shows a captcha", ordered = ordered)
                c.b("pin") -> return Step("needs-you", "Epic asks for your parental PIN", ordered = ordered)
                c.b("thanks") -> return Step("pressed", ordered = true)
                c.b("region") && !ordered -> return Step("ended", "Epic says it is not available in your region")
                c.b("paid") && !ordered -> if (++paid >= 4) return Step("ended", "Epic asks a price for it now, so nothing was ordered", soon = true)
                c.b("error") && ordered -> return Step("needs-you", "Epic's checkout showed an error", ordered = true)
            }
        }
        return Step("needs-you", if (seen) "Epic's checkout did not finish" else "Epic's checkout did not open", soon = !ordered, ordered = ordered)
    }

    /** A game whose offer id is not in the list: its own page is asked for the checkout, which is then opened as a page. */
    private suspend fun epicPage(url: String): Step {
        if (!url.startsWith("https://store.epicgames.com/")) return Step("needs-you", "Not an Epic store page")
        page.open(url)
        var pressed = false; var out = 0
        repeat(LOOKS) {
            delay(tick)
            val s = page.js(StoreSteps.js("epicPage")).obj() ?: return@repeat
            if (!pressed && (s.b("login") || s.s("logged") == "false")) { if (++out >= LOGIN_LOOKS) return Step("signed-out"); return@repeat }
            if (s.b("region")) return Step("ended", "Epic says it is not available in your region")
            if (s.b("age")) return Step("needs-you", "Epic asks for your date of birth")
            if (pressed) {
                if (s.b("captcha")) return Step("needs-you", "Epic shows a captcha")
                val frame = (page.js("([location.href].concat([...document.querySelectorAll('iframe')].map(f=>f.src)).find(u=>/\\/(purchase|checkout)\\?/.test(u))||'')") as? JsonPrimitive)?.contentOrNull ?: ""
                checkoutFrom(frame)?.let { return epicCheckout(it) }
                if (s.b("yes")) page.js(StoreSteps.js("epicYes")) else if (s.b("eula")) page.js(StoreSteps.js("epicEula"))
                return@repeat
            }
            if (s.b("cont")) { page.js(StoreSteps.js("epicContinue")); return@repeat }
            val btn = s.s("btn")
            if (Regex("in library|owned|^play\\b|installed").containsMatchIn(btn)) return Step("already")
            if (btn.isEmpty() || s.b("busy")) return@repeat
            if (!Regex("^get$|^free$|^get it free$|^claim").containsMatchIn(btn)) return Step("needs-you", "Epic's button says “${btn.take(40)}”", soon = true)
            if (page.js(StoreSteps.js("epicGet")).yes()) pressed = true
        }
        return Step("needs-you", if (pressed) "Epic's checkout did not open" else "The Epic page did not finish loading", soon = true)
    }

    // ---- GOG ----
    private suspend fun gogReady(): Boolean? {
        page.open(GOG_USER)
        repeat(20) {
            delay(tick)
            if (here()?.host == "www.gog.com") return get(GOG_USER)?.let { runCatching { Json.parseToJsonElement(it.text) }.getOrNull().obj()?.b("isLoggedIn") }
        }
        return null
    }
    private suspend fun gogLibrary(): Library {
        if (!(gogReady() ?: return Library.Unread)) return Library.SignedOut
        val out = mutableListOf<Owned>()
        for (n in 1..60) {
            val d = get("https://www.gog.com/account/getFilteredProducts?mediaType=1&page=$n&sortBy=title")?.let { runCatching { Json.parseToJsonElement(it.text) }.getOrNull().obj() } ?: return Library.Unread
            val list = d["products"] as? JsonArray ?: return Library.Unread
            for (p in list) p.obj()?.let { out += Owned(it.s("title"), it.s("url")) }
            if (n >= ((d["totalPages"] as? JsonPrimitive)?.intOrNull ?: 1)) break
        }
        return Library.Games(out)
    }
    private suspend fun gogClaim(): Step = get("https://www.gog.com/giveaway/claim")?.let { gogAnswer(it.status, it.text) } ?: Step("failed", "No connection to GOG", soon = true)

    // ---- itch.io ----
    private suspend fun itchLibrary(pages: Int): Library {
        page.open(ITCH_LIST)
        var h: Here? = null
        for (i in 1..30) { delay(tick); h = here(); if (h?.host == "itch.io") break }
        if (h?.host != "itch.io") return Library.Unread
        if (LOGIN.containsMatchIn(h.path)) return Library.SignedOut
        val out = linkedMapOf<String, Owned>()
        for (n in 1..pages) {
            val g = get(ITCH_LIST + if (n > 1) "?page=$n" else "") ?: return Library.Unread
            if (LOGIN.containsMatchIn(g.url)) return Library.SignedOut
            if (g.status != 200) { if (n == 1) return Library.Unread; break }
            val fresh = itchGames(g.text).filter { (it.link.ifEmpty { it.title }) !in out }
            if (fresh.isEmpty()) break
            fresh.associateByTo(out) { it.link.ifEmpty { it.title } }
        }
        return Library.Games(out.values.toList())
    }

    /** The same three presses as the PC: the game page, its purchase box, the download page. Never a price field. */
    private suspend fun itch(url: String): Step {
        if (!Regex("^https://[a-z0-9-]+\\.itch\\.io/[a-z0-9_-]+/?(?:[?#].*)?$", RegexOption.IGNORE_CASE).matches(url)) return Step("needs-you", "Not an itch.io game page")
        val home = URI(url).host.lowercase()
        page.open(url)
        val did = mutableSetOf<String>(); var empty = 0; var owns = false
        suspend fun press(what: String) { did += what; val r = page.js(StoreSteps.js("itch" + what.replaceFirstChar { it.uppercase() })); if ((r as? JsonPrimitive)?.booleanOrNull == false) did -= what }
        repeat(LOOKS) {
            delay(tick)
            val s = page.js(StoreSteps.js("itchPage")).obj() ?: return@repeat
            if (!s.b("ready") || s.s("host").isEmpty()) return@repeat
            val at = s.s("at"); val price = (s["price"] as? JsonPrimitive)?.intOrNull
            if (s.b("captcha")) return Step("needs-you", "itch.io shows a captcha")
            if (at == "login") return Step("signed-out")
            if ("claim" in did) { if (s.b("claimed") || at == "site" || (at == "download" && !s.b("claim"))) return Step("pressed", ordered = true); return@repeat }
            if (at == "site" || s.s("host").lowercase() != home) return Step("needs-you", "itch.io opened a different page")
            if (s.b("missing")) return Step("ended", "itch.io no longer has this page")
            if (at == "download") {
                if (s.b("account")) return Step("signed-out")
                if (s.b("claim")) { press("claim"); return@repeat }
                if (s.b("owned") || s.b("claimed") || owns) return Step("already")
                if (s.b("files") && ++empty >= 3) return Step("needs-you", "itch.io gives this one as a plain download, with nothing to claim")
                return@repeat
            }
            if (s.b("owned")) owns = true
            if (s.b("owned") && !s.b("buy") && !s.b("skip")) return Step("already")
            if (price != null && price > 0) return Step("ended", "itch.io asks a price for it now")
            if (price != 0) return@repeat
            val next = if (s.b("skip") || at == "purchase") "skip" else "buy"
            if (s.b(next) && next !in did) press(next)
        }
        return Step("needs-you", if ("claim" in did) "itch.io did not answer the claim" else "The itch.io page was not the one SpotLootWin knows", ordered = "claim" in did)
    }

    private companion object {
        const val LOOKS = 80; const val LOGIN_LOOKS = 25
        val LOGIN = Regex("/(login|register)\\b")
    }
}

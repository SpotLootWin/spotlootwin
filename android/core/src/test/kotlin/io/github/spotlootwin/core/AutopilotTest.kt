package io.github.spotlootwin.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AutopilotTest {
    private val now = Instant.parse("2026-12-30T17:00:00Z")
    private val ns = "d5241c76f178492ea1540fce45616757"
    private fun offer(id: String, store: String, epic: String? = null, url: String = "https://example.com/$id", title: String = "Game $id") =
        Offer(id, title, store, "PC", "game", url, now.minusSeconds(3600), now.plusSeconds(80_000), 9.99, "$", null, null, "official", false, emptyList(), epic?.let { ns }, epic)
    private val on = AutoState(on = AUTO_STORES.toSet())
    private fun e(c: Char) = c.toString().repeat(32)

    @Test fun plansOnlyWhatItMay() {
        val a = offer("a", "Epic Games")
        fun ids(l: List<Offer>, s: AutoState = on, claimed: Set<String> = emptySet(), off: Set<String> = emptySet(), paused: Set<String> = emptySet()) = planLoot(l, now, s, claimed, off, paused).map { it.id }
        assertEquals(listOf("a"), ids(listOf(a)))
        assertEquals(emptyList(), ids(listOf(a), AutoState()), "off until switched on")
        assertEquals(emptyList(), ids(listOf(offer("s", "Steam")), AutoState(on = setOf("Steam"))), "Steam never")
        assertEquals(emptyList(), ids(listOf(a), claimed = setOf("a")))
        assertEquals(emptyList(), ids(listOf(a), off = setOf("Epic Games")))
        assertEquals(emptyList(), ids(listOf(a), paused = setOf("Epic Games")))
        assertEquals(emptyList(), ids(listOf(a.copy(to = now.minusSeconds(1)), a.copy(kind = "loot"), a.copy(platform = "Android"), a.copy(trust = "third"), a.copy(trial = true), a.copy(needs = "Needs Prime"), a.copy(title = "Game Demo"))))
        val t = now.toEpochMilli()
        fun tried(r: String, hours: Int, soon: Boolean = false) = on.copy(tried = mapOf("a" to Try(r, t - hours * 3_600_000L, soon)))
        assertEquals(emptyList(), ids(listOf(a), tried("needs-you", 5)))
        assertEquals(listOf("a"), ids(listOf(a), tried("needs-you", 5, soon = true)))
        assertEquals(listOf("a"), ids(listOf(a), tried("failed", 3)))
        assertEquals(emptyList(), ids(listOf(a), tried("looted", 500)))
        assertEquals(emptyList(), ids(listOf(a), tried("signed-out", 1)))
        assertEquals(listOf("a"), ids(listOf(a), tried("signed-out", 1).signedIn("Epic Games", t)), "again right after the sign-in")
        assertEquals(setOf("GOG"), readPaused("""{"paused":{"GOG":"changed"}}"""))
        assertEquals(emptySet(), readPaused("not json"))
        assertFalse("Steam" in readAuto("""{"on":["Steam","GOG"]}""").on)
    }

    @Test fun readsTheStoresAnswers() {
        assertEquals("pressed", gogAnswer(200, "{}").r)
        assertEquals("already", gogAnswer(409, """{"message":"Already claimed"}""").r)
        assertEquals("signed-out", gogAnswer(401, "").r)
        assertEquals("ended", gogAnswer(200, """{"message":"Giveaway has ended"}""").r)
        assertEquals("needs-you", gogAnswer(200, "<html>").r)
        assertEquals("https://store.epicgames.com/purchase?offers=1-$ns-${e('a')}&showNavigation=true", checkoutFrom("https://store.epicgames.com/purchase?highlightColor=0&offers=1-$ns-${e('a')}&orderId=#/purchase/payment-methods"))
        assertNull(checkoutFrom("https://evil.example/purchase?offers=1-$ns-${e('a')}"))
        assertEquals("anne and the 2 kings", nameKey("Anne & the II Kings!"))
        assertEquals(listOf(Owned("A & B", "https://x.itch.io/a-b")), itchGames("""<div class="game_cell x" data-game_id="1"><a href="https://x.itch.io/a-b/download/k"></a><div class="game_title"><a class="title" href="x">A &amp; B</a></div></div>"""))
        assertTrue(StoreSteps.js("epicCheckout").contains("place order")); assertTrue(StoreSteps.rule("Epic Games").contains("bots"))
    }

    /** Stores as far as the run can tell: which page is open, what it holds, what has been ordered. */
    private inner class Fake(var signedIn: Boolean = true, val total: String = "free", val captcha: Boolean = false, val history: Boolean = true) : StorePage {
        var url = ""; val opened = mutableListOf<String>(); val library = mutableListOf<String>(); var orders = 0; var got: String? = null
        override suspend fun open(url: String) { opened += url; this.url = if (url.contains("/id/login") && signedIn) "https://accounts.epicgames.com/account/transactions" else url }
        override suspend fun js(code: String): JsonElement? = Json.parseToJsonElement(when {
            code.startsWith("({h:") -> java.net.URI(url).let { """{"h":"${it.host}","p":"${it.path}","r":"complete"}""" }
            code.contains("ajaxGetOrderHistory") -> { got = """{"orders":[{"items":[${library.joinToString { """{"description":"x","namespace":"$ns","offerId":"$it"}""" }}]}]}"""; "true" }
            code == "window.__slwGot" -> """{"s":200,"u":"","t":${JsonPrimitive(got!!)}}"""
            code == StoreSteps.js("epicCheckout") -> when {
                captcha -> """{"captcha":true,"order":true,"clicked":""}"""
                total != "free" -> """{"paid":true,"order":true,"clicked":""}"""
                orders == 0 || got == null -> { orders++; got = null; if (history) library += Regex("offers=1-$ns-([0-9a-f]{32})").findAll(url).map { it.groupValues[1] }; got = ""; """{"order":true,"clicked":"order"}""" }
                else -> """{"thanks":true,"clicked":""}"""
            }
            else -> "null"
        })
    }
    private fun go(p: Fake, vararg o: Offer): Pair<AutoState, List<Item>> = runBlocking {
        val items = mutableListOf<Item>()
        val s = lootRun(p, o.toList(), on, { now.toEpochMilli() }, Long.MAX_VALUE, { _, i -> items += i }, tick = 1)
        s to items
    }

    @Test fun epicGamesAreOrderedTogetherAndConfirmed() {
        val p = Fake(); p.library += e('c')
        val (s, items) = go(p, offer("a", "Epic Games", e('a')), offer("b", "Epic Games", e('b')), offer("c", "Epic Games", e('c')))
        assertEquals(mapOf("a" to "looted", "b" to "looted", "c" to "already"), items.associate { it.id to it.r })
        assertEquals(1, p.orders); assertEquals(1, p.opened.count { "purchase" in it }); assertFalse(p.opened.any { e('c') in it }, "an owned game is not touched")
        assertEquals(true, s.signedIn["Epic Games"]); assertEquals(3, s.runs[0].items.size)
        assertEquals(emptyList(), planLoot(listOf(offer("a", "Epic Games", e('a'))), now.plusSeconds(60_000), s, emptySet()))
    }
    @Test fun neverPaysAndNeverAnswersACaptcha() {
        val paid = Fake(total = "9.99"); assertEquals("ended", go(paid, offer("a", "Epic Games", e('a'))).second[0].r); assertEquals(0, paid.orders)
        val cap = Fake(captcha = true)
        val r = go(cap, offer("a", "Epic Games", e('a')), offer("b", "Epic Games", e('b'))).second
        assertEquals(listOf("needs-you", "needs-you"), r.map { it.r }); assertEquals(0, cap.orders); assertEquals(1, cap.opened.count { "purchase" in it }, "it does not keep knocking")
    }
    @Test fun signedOutAndUnconfirmedAreSaidSo() {
        val out = Fake(signedIn = false); val (s, i) = go(out, offer("a", "Epic Games", e('a')))
        assertEquals("signed-out", i[0].r); assertEquals(false, s.signedIn["Epic Games"]); assertFalse(out.opened.any { "purchase" in it })
        assertEquals("pressed", go(Fake(history = false), offer("a", "Epic Games", e('a'))).second[0].r, "not called looted until the library lists it")
    }
}

package io.github.spotlootwin.core

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class ClaimingTest {
    private val ns = "d5241c76f178492ea1540fce45616757"; private val id = "72467132b3e742c79481a79eaf6c9acc"
    private fun offer(i: String, store: String, epic: Boolean = false) = Offer(i, "Game $i", store, "PC", "game", "https://example.com/$i", null, null, 9.99, "€", null, null, "official", false, emptyList(),
        if (epic) ns else null, if (epic) id.dropLast(1) + i.last() else null)

    @Test fun epicGamesShareOneCheckout() {
        val a = offer("a", "Epic Games", true); val b = offer("b", "Epic Games", true); val g = offer("g", "GOG"); val e = offer("e", "Epic Games")
        assertEquals("https://store.epicgames.com/purchase?offers=1-$ns-${id.dropLast(1)}a&showNavigation=true", claimUrl(a))
        assertEquals("https://example.com/e", claimUrl(e), "no ids: the game's own page")
        val run = planRun(listOf(a, g, b, e))
        assertEquals(listOf(listOf("a", "b"), listOf("g"), listOf("e")), run.map { s -> s.games.map { it.id } })
        assertEquals("2 Epic Games games in one checkout", run[0].title)
        assertTrue(run[0].url.contains("offers=1-$ns-${id.dropLast(1)}a&offers=1-$ns-${id.dropLast(1)}b"))
        assertEquals(listOf(listOf("a")), planRun(listOf(a)).map { s -> s.games.map { it.id } })
    }

    @Test fun feedEpicIdsAreRead() {
        val f = parseFeed("""{"offers":[{"id":"x","title":"X","store":"Epic Games","platform":"PC","kind":"game","url":"https://store.epicgames.com/p/x","epic":{"ns":"$ns","id":"$id"}},
            {"id":"y","title":"Y","store":"Epic Games","platform":"PC","kind":"game","url":"https://store.epicgames.com/p/y","epic":{"ns":"not-hex","id":"$id"}}]}""")
        assertEquals(ns, f.offers[0].epicNs); assertEquals(null, f.offers[1].epicNs)
    }

    @Test fun readsWhatTheStoreSays() {
        assertEquals(PageSays.TOOK_IT, readPage("Epic Games", "Thanks for your order! Your games are ready", false))
        assertEquals(PageSays.CAPTCHA, readPage("Epic Games", "Place Order", true))
        assertEquals(PageSays.CAPTCHA, readPage("Epic Games", "Please complete the security check", false))
        assertEquals(PageSays.NOTHING, readPage("Epic Games", "Place Order · Price €0.00", false))
        assertEquals(PageSays.TOOK_IT, readPage("GOG", "The game was added to your library", false))
        assertEquals(PageSays.TOOK_IT, readPage("Some Store", "You already own this game", false))
    }

    @Test fun needsTravelAndCloseWhenLooted() {
        val pc = AccountFile(needs = mapOf("a" to Need("A", "Epic Games", "Epic shows a captcha", 10, "pc1"), "b" to Need("B", "Epic Games", "captcha", 10)))
        val phone = AccountFile().withClaim("b", Claim("B", "Epic Games", at = 20))
        val m = merge(pc, phone)
        assertEquals(setOf("a"), m.openNeeds().keys)
        assertEquals(emptySet(), m.withNeedDone("a", 30).openNeeds().keys)
        assertEquals(m.withNeedDone("a", 30).needs, merge(m.withNeedDone("a", 30), pc).needs, "a later 'done' wins")
        assertEquals(m, readAccount(writeAccount(m)))
    }
}

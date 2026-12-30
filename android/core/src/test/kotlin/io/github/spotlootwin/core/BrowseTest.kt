package io.github.spotlootwin.core

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class BrowseTest {
    private val now = Instant.parse("2026-12-30T17:00:00Z")
    private val feed = parseFeed("""{"offers":[
      {"id":"a","title":"Crab & Treasure II","store":"Epic Games","platform":"PC","kind":"game","url":"https://x.com/a","from":"2026-12-30T16:00:00Z","to":"2026-12-31T16:00:00Z","price":29.99,"cur":"$","genres":["Action"],"rating":80,"ratingFrom":"Metacritic","shots":["https://x.com/1.jpg","javascript:1"],"developer":"Aggro"},
      {"id":"b","title":"Bees","store":"itch.io","platform":"PC","kind":"game","url":"https://x.com/b","from":"2026-12-20T16:00:00Z","to":"2027-01-05T16:00:00Z","genres":["Casual","Action"]},
      {"id":"p","title":"Prime","store":"Amazon Prime","platform":"PC","kind":"game","url":"https://x.com/p","needs":"Needs Prime"}],
      "upcoming":[{"id":"m","title":"Mystery","store":"Epic Games","platform":"PC","kind":"game","url":"https://x.com/m","from":"2026-12-31T16:00:00Z"},
      {"id":"ps","title":"PS","store":"PlayStation Plus","platform":"PlayStation","kind":"game","url":"https://x.com/ps","from":"2027-01-05T10:00:00Z"}]}""")

    @Test fun listSearchFilterSort() {
        val l = phoneOffers(feed, now, PhonePrefs())
        assertEquals(listOf("a", "b"), l.map { it.id }, "a game that needs a subscription is not free")
        assertTrue("p" in phoneOffers(feed, now, PhonePrefs(includeNeeds = true)).map { it.id })
        assertEquals(listOf("b"), phoneOffers(feed, now, PhonePrefs(hidden = setOf("a"))).map { it.id })
        fun ids(b: Browse) = browse(l, b).map { it.id }
        assertEquals(listOf("a"), ids(Browse(query = "treasure 2"))); assertEquals(listOf("a"), ids(Browse(query = "AGGRO"))); assertEquals(emptyList(), ids(Browse(query = "zzz")))
        assertEquals(listOf("b"), ids(Browse(store = "itch.io"))); assertEquals(listOf("a", "b"), ids(Browse(genre = "Action"))); assertEquals(listOf("b"), ids(Browse(genre = "Casual")))
        assertEquals(listOf("a", "b"), ids(Browse(sort = SortBy.WORTH))); assertEquals(listOf("a", "b"), ids(Browse(sort = SortBy.NEWEST)))
        assertFalse(Browse(sort = SortBy.WORTH).narrowed)
        assertEquals(listOf("https://x.com/1.jpg"), l[0].shots); assertEquals(80, l[0].rating)
    }
    @Test fun comingNextAndStats() {
        assertEquals(listOf("m"), comingNext(feed, now, PhonePrefs()).map { it.id })
        assertEquals(emptyList(), comingNext(feed, now, PhonePrefs(storesOff = setOf("Epic Games"))))
        val s = lootStats(listOf(Claim("A", "Epic Games", 10.0, "$", at = 5), Claim("B", "Epic Games", 5.5, "$", at = 50), Claim("C", "GOG", 0.0, "€", at = 60), Claim("D", "GOG", 9.0, "€", at = 60, gone = true)), 50)
        assertEquals(Stats(3, "$15.50", 2, listOf("Epic Games" to 2, "GOG" to 1)), s)
        assertTrue(isQuiet(23) && isQuiet(3)); assertFalse(isQuiet(8) || isQuiet(22))
    }
}

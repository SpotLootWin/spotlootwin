package io.github.spotlootwin.core

import java.io.File
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class FeedTest {
    private val sample = """{"v":1,"status":{"updatedAt":"2026-12-18T05:15:53Z"},"offers":[
      {"id":"epic-a","title":"Game A","store":"Epic Games","platform":"PC","kind":"game","url":"https://store.epicgames.com/p/a","from":"2026-12-11T16:00:00Z","to":"2026-12-19T16:00:00Z","price":19.99,"cur":"€","trust":"official"},
      {"id":"gog-b","title":"Game B","store":"GOG","platform":"PC","kind":"game","url":"https://www.gog.com/b","from":"2026-12-17T00:00:00Z","to":"2026-12-25T00:00:00Z","trust":"official"},
      {"id":"bad","title":"Bad link","store":"X","platform":"PC","kind":"game","url":"javascript:alert(1)","trust":"official"},
      {"id":"ios","title":"Phone game","store":"Apple App Store","platform":"iOS","kind":"game","url":"https://apps.apple.com/x","trust":"official"},
      {"id":"loot","title":"Skin","store":"In-game loot","platform":"PC","kind":"loot","url":"https://example.com/l","trust":"via"},
      {"id":"key","title":"Key","store":"Key giveaway","platform":"PC","kind":"game","url":"https://example.com/k","trust":"third"},
      {"id":"old","title":"Ended","store":"Steam","platform":"PC","kind":"game","url":"https://store.steampowered.com/app/1","to":"2026-12-01T00:00:00Z","trust":"official"},
      {"title":"no id"}, 42
    ]}"""
    private val now = Instant.parse("2026-12-18T07:00:00Z")

    @Test fun parsesAndDropsUnsafeOrBroken() {
        val f = parseFeed(sample)
        assertEquals(Instant.parse("2026-12-18T05:15:53Z"), f.updatedAt)
        assertEquals(listOf("epic-a", "gog-b", "ios", "loot", "key", "old"), f.offers.map { it.id })
    }

    @Test fun phoneListKeepsWholeLiveGamesEndingSoonestFirst() {
        val list = phoneOffers(parseFeed(sample), now, PhonePrefs())
        assertEquals(listOf("epic-a", "gog-b"), list.map { it.id })
        assertEquals(listOf("gog-b"), phoneOffers(parseFeed(sample), now, PhonePrefs(storesOff = setOf("Epic Games"))).map { it.id })
        assertTrue("loot" in phoneOffers(parseFeed(sample), now, PhonePrefs(includeLoot = true)).map { it.id })
    }

    @Test fun firstRunLearnsSilentlyThenAlertsOnlyNewUnclaimed() {
        val list = phoneOffers(parseFeed(sample), now, PhonePrefs())
        val first = planAlerts(list, null, emptySet())
        assertEquals(emptyList(), first.alert)
        val next = planAlerts(list, setOf("epic-a", "gone-offer"), emptySet())
        assertEquals(listOf("gog-b"), next.alert.map { it.id })
        assertEquals(setOf("epic-a", "gog-b"), next.seen)
        assertEquals(emptyList(), planAlerts(list, setOf("epic-a"), setOf("gog-b")).alert)
    }

    @Test fun endingSoonOnlyOnce() {
        val list = phoneOffers(parseFeed(sample), now, PhonePrefs())
        assertEquals(listOf("epic-a"), endingSoon(list, now.plusSeconds(15 * 3600), emptySet(), emptySet()).map { it.id })
        assertEquals(emptyList(), endingSoon(list, now.plusSeconds(15 * 3600), emptySet(), setOf("epic-a")))
    }

    @Test fun lootRunAndWorth() {
        val list = phoneOffers(parseFeed(sample), now, PhonePrefs())
        assertEquals(listOf("gog-b"), lootQueue(list, setOf("epic-a")).map { it.id })
        assertEquals("€19.99", worthText(list))
        assertEquals("", worthText(list.filter { it.id == "gog-b" }))
        assertEquals("Epic Games · worth €19.99", alertBody(list.take(1)))
        assertEquals("33 h left", leftText(list[0], now))
        assertEquals("6 days left", leftText(list[1], now))
    }

    /** The real feed in the repository parses, so a feed change that breaks the phone is caught here. */
    @Test fun realFeedParses() {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "feed.json") }.firstOrNull { it.isFile } ?: return
        val f = parseFeed(file.readText())
        assertTrue(f.offers.size > 10, "only ${f.offers.size} offers read")
    }
}

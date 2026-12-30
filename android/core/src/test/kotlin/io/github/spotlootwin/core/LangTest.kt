package io.github.spotlootwin.core

import java.io.File
import java.time.Instant
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class LangTest {
    @AfterTest fun back() { Lang.he = false }
    private val lit = Regex("\"((?:[^\"\\\\]|\\\\.)*)\"")
    private fun plain(s: String) = s.replace("\\\"", "\"")
    private fun gaps(s: String) = Regex("\\{\\d\\}").findAll(s).map { it.value }.sorted().toList()

    @Test fun everyTextHasHebrew() {
        val files = listOf(File("src/main/kotlin"), File("../app/src/main/java")).flatMap { d -> assertTrue(d.isDirectory, "$d"); d.walkTopDown().filter { it.extension == "kt" }.toList() }
        val need = sortedSetOf<String>()
        for (f in files) for (line in f.readLines()) {
            Regex("\\btr\\(" + lit.pattern).findAll(line).forEach { need += plain(it.groupValues[1]) }
            // What autopilot writes down in English is shown in Hebrew later.
            if ("Step(\"" in line) lit.findAll(line.substringAfter("Step(")).map { plain(it.groupValues[1]).replace("\$store", "Epic") }.filter { ' ' in it && '$' !in it && it.first().isLetter() && "iframe" !in it }.forEach { need += it }
        }
        need += SortBy.entries.map { it.label }; need += AUTO_STORES.map { StoreSteps.rule(it) }
        assertTrue(need.size > 150, "found ${need.size}")
        Lang.he = true
        assertEquals(emptyList(), need.filter { trText(it) == it }, "no Hebrew for these")
        for ((k, v) in Lang.words) assertEquals(gaps(k), gaps(v), k)
    }

    @Test fun finishedSentencesNamesAndTimes() {
        assertEquals("Sign in to GOG", tr("Sign in to {0}", "GOG"))
        Lang.he = true
        assertEquals("התחברות ל-\u2068GOG\u2069", tr("Sign in to {0}", "GOG"))
        assertEquals("GOG ענתה: \u2068Try later\u2069", trText("GOG said: Try later"))
        assertEquals("Portal 2", trText("Portal 2"), "a name is left alone")
        assertEquals("לפני 5 דקות", agoText(0, 5 * 60_000)); assertEquals("לפני שעה", agoText(0, 70 * 60_000L))
        val now = Instant.parse("2026-12-30T10:00:00Z")
        val o = Offer("a", "A", "GOG", "PC", "game", "https://x.com", null, now.plusSeconds(3 * 86_400), 1.0, "$", null, null, "official", false, emptyList())
        assertEquals("נשארו 3 ימים", leftText(o, now))
    }
}

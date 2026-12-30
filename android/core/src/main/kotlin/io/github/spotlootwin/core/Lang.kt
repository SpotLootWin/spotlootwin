package io.github.spotlootwin.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.Locale

/**
 * The app's texts are written in English in the code; he.json has the Hebrew for each. A text without a Hebrew line
 * stays English, and LangTest fails, so none is forgotten. {0}, {1} stand for names and numbers.
 */
object Lang {
    @Volatile var he = false
    /** For dates. English texts on a phone in Hebrew get English dates. */
    val locale: Locale get() = if (he) Locale("he") else Locale.getDefault().let { if (it.language in setOf("he", "iw")) Locale.ENGLISH else it }
    internal val words: Map<String, String> by lazy {
        (Json.parseToJsonElement(Lang::class.java.getResource("/he.json")!!.readText()) as JsonObject).mapValues { (it.value as JsonPrimitive).content }
    }
    /** The lines with a gap in them, to recognise a finished sentence that was stored in English. */
    internal val gaps: List<Pair<Regex, String>> by lazy {
        words.filter { (k, _) -> "{0}" in k && k.length > 12 }.map { (k, v) -> Regex(k.split(Regex("\\{\\d\\}")).joinToString("(.+)") { Regex.escape(it) }) to v }
    }
}

/** A name inside a sentence of the other direction keeps its own order: "Portal 2!" stays "Portal 2!". */
fun iso(s: String): String = if (Lang.he && s.isNotEmpty()) "\u2068$s\u2069" else s
private fun fill(t: String, args: List<Any?>) = Regex("\\{(\\d)\\}").replace(t) { m -> args.getOrNull(m.groupValues[1].toInt()).let { if (it is String && '\u2068' !in it) iso(it) else it.toString() } }

/** An app text in the user's language. Always called with the text itself, so that LangTest can find it. */
fun tr(en: String, vararg args: Any?): String = fill(if (Lang.he) Lang.words[en] ?: en else en, args.toList())

/** The same for a text that is only known when the app runs: a genre, or a note autopilot saved in English. */
fun trText(en: String): String {
    if (!Lang.he) return en
    Lang.words[en]?.let { return it }
    for ((re, he) in Lang.gaps) re.matchEntire(en)?.let { return fill(he, it.groupValues.drop(1)) }
    return en
}

/** How long ago, in words. */
fun agoText(at: Long, now: Long = System.currentTimeMillis()): String {
    val min = (now - at) / 60_000
    return when {
        min < 1 -> tr("just now")
        min < 60 -> tr("{0} min ago", min)
        min < 48 * 60 -> if (min < 120) tr("1 hour ago") else tr("{0} hours ago", min / 60)
        else -> tr("{0} days ago", min / 1440)
    }
}

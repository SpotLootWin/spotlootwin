package io.github.spotlootwin.core

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * The shared account file: one small JSON file that every SpotLootWin app of one user reads and writes, kept in the
 * user's own cloud storage (a hidden app folder in their Google Drive). No SpotLootWin server is involved, and each
 * app works on its own: the phone never waits for the PC, it merges whatever the file holds when it next syncs.
 *
 * Merging is per entry, newest change wins ([Claim.u], [Switch.u]), so two devices that changed different games
 * never lose each other's work, and a removal travels as a "gone" entry instead of a missing one.
 * The fields of [Claim] match the PC app's marks.claimed entries ({t, s, p, c, at}), so the PC maps them 1:1.
 */
@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class AccountFile(
    @EncodeDefault val v: Int = 1,
    @EncodeDefault val kind: String = KIND,
    val claimed: Map<String, Claim> = emptyMap(),
    /** Stores switched off, by store name, the PC's marks.off. */
    val off: Map<String, Switch> = emptyMap(),
    val devices: Map<String, Device> = emptyMap(),
    /** Games a device could not finish on its own (a captcha, a sign-in), handed to whichever device the user is at. */
    val needs: Map<String, Need> = emptyMap(),
) {
    /** Offer ids the user looted (or marked as looted) and has not taken back. */
    fun claimedIds(): Set<String> = claimed.filterValues { !it.gone }.keys
    fun storesOff(): Set<String> = off.filterValues { it.v }.keys

    fun withClaim(id: String, claim: Claim): AccountFile = copy(claimed = claimed + (id to claim))
    fun withoutClaim(id: String, now: Long, device: String): AccountFile =
        claimed[id]?.let { copy(claimed = claimed + (id to it.copy(gone = true, u = now, by = device))) } ?: this
    fun withStore(store: String, isOff: Boolean, now: Long): AccountFile = copy(off = off + (store to Switch(isOff, now)))
    fun seenBy(id: String, device: Device): AccountFile = copy(devices = devices + (id to device))

    /** Handed over and not finished yet: not done, and not looted since. */
    fun openNeeds(): Map<String, Need> = needs.filter { (id, n) -> !n.done && (claimed[id]?.gone != false) }
    fun withNeedDone(id: String, now: Long): AccountFile = needs[id]?.let { copy(needs = needs + (id to it.copy(done = true, u = now))) } ?: this

    companion object { const val KIND = "spotlootwin-account" }
}

@Serializable
data class Claim(
    /** Title, store, price and currency at the time, so the entry still reads well after the offer ends. */
    val t: String,
    val s: String,
    val p: Double = 0.0,
    val c: String = "€",
    /** When it was looted, ms since 1970. */
    val at: Long,
    /** Last change to this entry, ms since 1970: the newest wins in a merge. */
    val u: Long = at,
    /** Which device made the last change. */
    val by: String = "",
    /** true once the store itself confirmed it; false means "marked by you". */
    val confirmed: Boolean = false,
    /** Taken back (unmarked). Kept so the removal reaches the other devices. */
    val gone: Boolean = false,
)

/** One game handed over: what it is, why (shown to the user), and when; done once someone finished it. */
@Serializable
data class Need(val t: String, val s: String, val why: String = "", val u: Long, val by: String = "", val done: Boolean = false)

@Serializable
data class Switch(val v: Boolean, val u: Long)

@Serializable
data class Device(val name: String, val kind: String, val seen: Long)

private fun newer(a: Claim, b: Claim): Claim = when {
    a.u != b.u -> if (a.u > b.u) a else b
    a.gone != b.gone -> if (a.gone) b else a            // a tie keeps the game rather than losing it
    else -> if (a.confirmed || !b.confirmed) a else b    // and the store's word over "marked by you"
}

/** Merges two copies of the account file. Order does not matter: merge(a, b) == merge(b, a). */
fun merge(a: AccountFile, b: AccountFile): AccountFile = AccountFile(
    claimed = (a.claimed.keys + b.claimed.keys).associateWith { k ->
        val x = a.claimed[k]; val y = b.claimed[k]
        if (x == null) y!! else if (y == null) x else newer(x, y)
    }.toSortedMap(),
    off = (a.off.keys + b.off.keys).associateWith { k ->
        val x = a.off[k]; val y = b.off[k]
        if (x == null) y!! else if (y == null) x else if (x.u != y.u) (if (x.u > y.u) x else y) else Switch(x.v && y.v, x.u)
    }.toSortedMap(),
    devices = (a.devices.keys + b.devices.keys).associateWith { k ->
        val x = a.devices[k]; val y = b.devices[k]
        if (x == null) y!! else if (y == null) x else if (x.seen >= y.seen) x else y
    }.toSortedMap(),
    needs = (a.needs.keys + b.needs.keys).associateWith { k ->
        val x = a.needs[k]; val y = b.needs[k]
        if (x == null) y!! else if (y == null) x else if (x.u != y.u) (if (x.u > y.u) x else y) else if (x.done) x else y
    }.toSortedMap(),
)

val accountJson = Json { ignoreUnknownKeys = true; encodeDefaults = false; prettyPrint = false }

fun readAccount(text: String): AccountFile {
    val f = accountJson.decodeFromString(AccountFile.serializer(), text)
    require(f.kind == AccountFile.KIND) { "not a SpotLootWin account file" }
    require(f.v == 1) { "account file version ${f.v} is newer than this app" }
    return f
}

fun writeAccount(f: AccountFile): String = accountJson.encodeToString(AccountFile.serializer(), f)

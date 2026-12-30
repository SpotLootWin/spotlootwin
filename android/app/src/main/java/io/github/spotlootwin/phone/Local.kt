package io.github.spotlootwin.phone

import android.content.Context
import io.github.spotlootwin.core.AccountFile
import io.github.spotlootwin.core.AutoState
import io.github.spotlootwin.core.Feed
import io.github.spotlootwin.core.PhonePrefs
import io.github.spotlootwin.core.parseFeed
import io.github.spotlootwin.core.readAccount
import io.github.spotlootwin.core.readAuto
import io.github.spotlootwin.core.writeAuto
import io.github.spotlootwin.core.writeAccount
import java.io.File
import java.util.UUID

/**
 * Everything the phone keeps, on the phone. The account file here is the phone's own copy: the app works from it
 * alone, and the Google Drive copy is only merged in when a sync runs.
 */
class Local(context: Context) {
    private val ctx = context.applicationContext
    private val sp = ctx.getSharedPreferences("slw", Context.MODE_PRIVATE)
    private val accountFile = File(ctx.filesDir, "account.json")
    private val feedFile = File(ctx.filesDir, "feed.json")

    val deviceId: String
        get() = sp.getString("device", null) ?: UUID.randomUUID().toString().also { sp.edit().putString("device", it).apply() }

    fun account(): AccountFile = synchronized(LOCK) {
        if (!accountFile.isFile) AccountFile() else runCatching { readAccount(accountFile.readText()) }.getOrElse {
            accountFile.copyTo(File(ctx.filesDir, "account.bad.json"), overwrite = true)   // kept aside, never lost silently
            AccountFile()
        }
    }

    /** Changes the account file in one step, so a sync and a tap never overwrite each other. */
    fun update(change: (AccountFile) -> AccountFile): AccountFile = synchronized(LOCK) {
        val next = change(account())
        val tmp = File(ctx.filesDir, "account.json.new")
        tmp.writeText(writeAccount(next)); tmp.renameTo(accountFile)
        next
    }

    /** Autopilot's switches, tries and reports. Kept on this phone only: its store sign-ins are here too. */
    private val autoFile = File(ctx.filesDir, "autopilot.json")
    fun auto(): AutoState = synchronized(LOCK) { runCatching { readAuto(autoFile.readText()) }.getOrDefault(AutoState()) }
    fun updateAuto(change: (AutoState) -> AutoState): AutoState = synchronized(LOCK) {
        val next = change(auto())
        val tmp = File(ctx.filesDir, "autopilot.json.new")
        tmp.writeText(writeAuto(next)); tmp.renameTo(autoFile)
        next
    }
    /** Stores paused for everyone (autopilot-rules.json), as last read. */
    var paused: Set<String>
        get() = sp.getStringSet("paused", emptySet())!!.toSet()
        set(v) = sp.edit().putStringSet("paused", v).apply()

    fun feed(): Feed? = runCatching { parseFeed(feedFile.readText()) }.getOrNull()
    fun saveFeed(text: String) { val tmp = File(ctx.filesDir, "feed.json.new"); tmp.writeText(text); tmp.renameTo(feedFile) }

    var feedTag: String?
        get() = sp.getString("feedTag", null)
        set(v) = sp.edit().putString("feedTag", v).apply()
    var feedCheckedAt: Long
        get() = sp.getLong("feedAt", 0)
        set(v) = sp.edit().putLong("feedAt", v).apply()

    /** Offer ids already alerted about; null until the first run has learnt what is there. */
    var seen: Set<String>?
        get() = sp.getStringSet("seen", null)?.toSet()
        set(v) = sp.edit().putStringSet("seen", v).apply()
    var reminded: Set<String>
        get() = sp.getStringSet("reminded", emptySet())!!.toSet()
        set(v) = sp.edit().putStringSet("reminded", v).apply()

    /** Hand-overs from the PC already told, as "id@time". */
    var needsTold: Set<String>
        get() = sp.getStringSet("needsTold", emptySet())!!.toSet()
        set(v) = sp.edit().putStringSet("needsTold", v).apply()

    var includePc: Boolean
        get() = sp.getBoolean("pc", true)
        set(v) = sp.edit().putBoolean("pc", v).apply()
    var includeLoot: Boolean
        get() = sp.getBoolean("loot", false)
        set(v) = sp.edit().putBoolean("loot", v).apply()
    var alertsOn: Boolean
        get() = sp.getBoolean("alerts", true)
        set(v) = sp.edit().putBoolean("alerts", v).apply()

    /** Simple (default): big art cards and one "Loot them all" button. Detailed: every fact and setting. */
    var detailed: Boolean
        get() = sp.getBoolean("detailed", false)
        set(v) = sp.edit().putBoolean("detailed", v).apply()
    /** The first-run "Which stores do you use?" card was answered or put away. */
    var storesPicked: Boolean
        get() = sp.getBoolean("storesPicked", false)
        set(v) = sp.edit().putBoolean("storesPicked", v).apply()

    fun prefs(): PhonePrefs = PhonePrefs(includePc = includePc, includeLoot = includeLoot, storesOff = account().storesOff())

    /** Google Drive sync: on once the user signed in. */
    var syncOn: Boolean
        get() = sp.getBoolean("sync", false)
        set(v) = sp.edit().putBoolean("sync", v).apply()
    var syncedAt: Long
        get() = sp.getLong("syncAt", 0)
        set(v) = sp.edit().putLong("syncAt", v).apply()
    var syncProblem: String?
        get() = sp.getString("syncProblem", null)
        set(v) = sp.edit().putString("syncProblem", v).apply()

    companion object { private val LOCK = Any() }
}

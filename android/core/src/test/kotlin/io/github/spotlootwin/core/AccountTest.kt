package io.github.spotlootwin.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AccountTest {
    private fun claim(t: String, at: Long, u: Long = at, gone: Boolean = false, confirmed: Boolean = false) = Claim(t, "Epic Games", 9.99, "€", at, u, "x", confirmed, gone)

    @Test fun mergeKeepsBothSidesAndNewestChangeWins() {
        val phone = AccountFile().withClaim("a", claim("A", 10)).withClaim("b", claim("B", 20)).withStore("Steam", true, 5)
        val pc = AccountFile().withClaim("b", claim("B", 20, u = 30, gone = true)).withClaim("c", claim("C", 25)).withStore("Steam", false, 7)
        val m = merge(phone, pc)
        assertEquals(setOf("a", "c"), m.claimedIds())
        assertEquals(emptySet(), m.storesOff())
        assertEquals(m, merge(pc, phone))
        assertEquals(m, merge(m, pc))
    }

    @Test fun tieKeepsTheGameAndTheStoresWord() {
        val a = AccountFile().withClaim("x", claim("X", 1, u = 5, gone = true))
        val b = AccountFile().withClaim("x", claim("X", 1, u = 5, confirmed = true))
        assertEquals(setOf("x"), merge(a, b).claimedIds())
        assertTrue(merge(a, b).claimed.getValue("x").confirmed)
    }

    @Test fun roundTripAndGuards() {
        val f = AccountFile().withClaim("a", claim("A", 10)).seenBy("d1", Device("Phone", "phone", 3))
        assertEquals(f, readAccount(writeAccount(f)))
        assertTrue(writeAccount(AccountFile()).contains("\"kind\":\"spotlootwin-account\""))
        assertFailsWith<IllegalArgumentException> { readAccount("""{"v":1,"kind":"other"}""") }
        assertFailsWith<IllegalArgumentException> { readAccount("""{"v":2,"kind":"spotlootwin-account"}""") }
    }

    /** A pretend Google Drive: list, download, create, update. */
    private class FakeDrive : Http {
        var file: String? = null; var version = 0; val calls = mutableListOf<String>()
        override fun call(method: String, url: String, headers: Map<String, String>, body: ByteArray?): Pair<Int, String> {
            calls += "$method ${url.substringBefore('?').substringAfter("googleapis.com")}"
            if (headers["Authorization"] != "Bearer tok") return 401 to ""
            return when {
                method == "GET" && url.contains("spaces=appDataFolder") -> 200 to (if (file == null) """{"files":[]}""" else """{"files":[{"id":"f1","version":"$version"}]}""")
                method == "GET" && url.endsWith("/f1?alt=media") -> 200 to file!!
                method == "POST" && url.contains("uploadType=multipart") -> { val s = body!!.decodeToString(); assertTrue(s.contains("\"appDataFolder\"")); file = s.split("\r\n")[7]; version++; 200 to "{}" }
                method == "PATCH" && url.contains("/f1?uploadType=media") -> { file = body!!.decodeToString(); version++; 200 to "{}" }
                else -> 404 to ""
            }
        }
    }

    @Test fun syncCreatesThenMergesThenStaysQuiet() {
        val drive = FakeDrive(); val store = DriveAppFolder({ "tok" }, drive)
        val phone = AccountFile().withClaim("a", claim("A", 10))
        assertNull(store.read())
        assertEquals(phone, syncAccount(phone, store))
        assertEquals(1, drive.version)
        // The PC adds a game while the phone is away.
        val pc = merge(readAccount(drive.file!!), AccountFile().withClaim("c", claim("C", 25)))
        syncAccount(pc, store)
        assertEquals(2, drive.version)
        val back = syncAccount(phone, store)
        assertEquals(setOf("a", "c"), back.claimedIds())
        assertEquals(2, drive.version, "nothing new from the phone, so nothing written")
    }

    @Test fun expiredSignInIsReported() {
        assertFailsWith<AuthExpired> { DriveAppFolder({ "old" }, FakeDrive()).read() }
    }
}

package io.github.spotlootwin.phone

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.view.View
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.widget.FrameLayout
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.StaleObjectException
import androidx.work.WorkManager
import io.github.spotlootwin.core.AccountFile
import io.github.spotlootwin.core.AutoState
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap

/**
 * Autopilot in a real Android system, with no screen of the app open: the real browser part, the real page scripts, and
 * stand-in pages for the stores. No store is contacted. Run by android.yml on an emulator.
 */
@RunWith(AndroidJUnit4::class)
class AutopilotOnPhoneTest {
    private val ctx: Context = InstrumentationRegistry.getInstrumentation().targetContext
    private val local = Local(ctx)
    private val ns = "d5241c76f178492ea1540fce45616757"
    private val hits = ConcurrentHashMap.newKeySet<String>()
    @Volatile private var signedIn = true
    @Volatile private var total = "$0.00"
    @Volatile private var captcha = false
    @Volatile private var seen = ""

    private fun id(c: Char) = c.toString().repeat(32)
    private fun offer(id: String, store: String, url: String, epic: String? = null) =
        """{"id":"$id","title":"Test game $id","store":"$store","platform":"PC","kind":"game","url":"$url","from":"${Instant.now().minusSeconds(3600)}","to":"${Instant.now().plusSeconds(80_000)}","price":9.99,"cur":"$","trust":"official"${if (epic != null) ""","epic":{"ns":"$ns","id":"$epic"}""" else ""}}"""
    private fun feed(vararg o: String) = local.saveFeed("""{"offers":[${o.joinToString()}]}""")

    @Before fun setUp() {
        // The app's own background check starts with the app and would bring in the real list: it is not part of these tests.
        WorkManager.getInstance(ctx).cancelAllWork().result.get(); Thread.sleep(3000)
        InstrumentationRegistry.getInstrumentation().uiAutomation.grantRuntimePermission(ctx.packageName, Manifest.permission.POST_NOTIFICATIONS)
        local.update { AccountFile() }
        local.updateAuto { AutoState(on = setOf("Epic Games", "GOG", "itch.io")) }
        local.paused = emptySet()
        ctx.getSystemService(NotificationManager::class.java).cancelAll()
        OffscreenPage.standIn = ::answer
    }
    @After fun tearDown() { OffscreenPage.standIn = null }

    private fun page(html: String, type: String = "text/html") = WebResourceResponse(type, "utf-8", html.byteInputStream())
    /** The stores. What a page's button does is a request here, so an order counts only when the page really made it. */
    private fun answer(r: WebResourceRequest): WebResourceResponse {
        val u = r.url; val at = u.host + u.path
        if (at.startsWith("store.epicgames.com/did/")) { hits += "order " + u.lastPathSegment; return page("ok") }
        if (at.startsWith("store.epicgames.com/seen/")) { seen = u.toString(); return page("ok") }
        return when {
            at == "www.epicgames.com/id/login" -> if (signedIn) page("<script>location.href='https://accounts.epicgames.com/account/transactions'</script>") else page("""<h1>Sign in</h1><form><p><input type="email" name="email" autocomplete="username" style="width:300px;height:44px"></p><p><input type="password" name="password" autocomplete="current-password" style="width:300px;height:44px" oninput="n.textContent='page has '+this.value.length+' letters'"></p></form><p id="n"></p>""")
            at == "accounts.epicgames.com/account/transactions" -> page("<h1>Transactions</h1>")
            at.endsWith("ajaxGetOrderHistory") -> page("""{"orders":[{"items":[${hits.filter { it.startsWith("order ") }.flatMap { it.removePrefix("order ").split("_") }.joinToString { """{"description":"g","namespace":"$ns","offerId":"$it"}""" }}]}]}""", "application/json")
            at == "store.epicgames.com/purchase" -> {
                val ids = u.getQueryParameters("offers").joinToString("_") { it.substringAfterLast('-') }
                // Drawn the way the store draws: only once the browser gives it a frame.
                page("""<body><div id=r></div>${if (captcha) "<iframe src='https://newassets.hcaptcha.com/x'></iframe>" else ""}<script>
                    fetch('/seen/x?lang='+navigator.language+'&hidden='+document.hidden+'&w='+innerWidth);
                    requestAnimationFrame(()=>{r.innerHTML='<p>Total <b>$total</b></p><button>Place Order</button>';
                    r.querySelector('button').onclick=()=>fetch('/did/$ids').then(()=>{r.innerHTML='<h1>Thanks for your order!</h1>'})})</script>""")
            }
            at == "store.epicgames.com/en-US/p/noid" -> page("""<egs-navigation isloggedin="true"></egs-navigation><aside><button class="_sidebarBuyButton_x">Get</button></aside>
                <script>document.querySelector('button').onclick=()=>{const f=document.createElement('iframe');f.src='https://store.epicgames.com/purchase?x=1&offers=1-$ns-${id('d')}#/purchase/payment-methods';document.body.append(f)}</script>""")
            at == "www.gog.com/userData.json" -> page("""{"isLoggedIn":$signedIn}""", "application/json")
            at == "www.gog.com/account/getFilteredProducts" -> page("""{"totalPages":1,"products":[${if ("gog" in hits) """{"title":"Test game g","url":"/game/g"}""" else ""}]}""", "application/json")
            at == "www.gog.com/giveaway/claim" -> { hits += "gog"; page("{}", "application/json") }
            at == "itch.io/my-purchases" -> page(if ("itch" in hits) """<div class="game_cell" data-game_id="7"><div class="game_title"><a href="https://dev.itch.io/i">Test game i</a></div></div>""" else "<p>none</p>")
            at == "dev.itch.io/i" -> page("""<script type="x">{"actual_price":0}</script><a class="buy_btn" href="https://dev.itch.io/i/purchase">Download or claim</a>""")
            at == "dev.itch.io/i/purchase" -> page("""<script type="x">{"actual_price":0}</script><a class="direct_download_btn" href="https://dev.itch.io/i/download/k">No thanks</a>""")
            at == "dev.itch.io/i/download/k" -> page("""<div class="claim_to_download_box"><form method="get" action="https://dev.itch.io/i/claim-key"><button>Claim</button></form></div>""")
            at == "dev.itch.io/i/claim-key" -> { hits += "itch"; page("<p>You claimed this game 1 second ago</p>") }
            else -> page("")
        }
    }
    private fun run() = runBlocking { Autopilot.run(ctx, tick = 250) }
    private fun last() = local.auto().runs.first().items.associate { it.id to it.r }
    private fun told(): List<String> { Thread.sleep(800); return ctx.getSystemService(NotificationManager::class.java).activeNotifications.map { it.notification.extras.getCharSequence("android.title").toString() } }

    @Test fun lootsEveryStoreWithTheAppClosed() {
        feed(offer("a", "Epic Games", "https://store.epicgames.com/en-US/p/a", id('a')), offer("b", "Epic Games", "https://store.epicgames.com/en-US/p/b", id('b')),
            offer("d", "Epic Games", "https://store.epicgames.com/en-US/p/noid"), offer("g", "GOG", "https://www.gog.com/en/game/g"), offer("i", "itch.io", "https://dev.itch.io/i"))
        run()
        println("seen: $seen")
        // The game without an offer id is confirmed by its id on the PC's side only: Epic's list names it differently here.
        assertEquals(mapOf("a" to "looted", "b" to "looted", "d" to "pressed", "g" to "looted", "i" to "looted"), last())
        assertTrue("one checkout for both", "order ${id('a')}_${id('b')}" in hits); assertTrue("order ${id('d')}" in hits)
        assertTrue("the page is really on a display: $seen", "hidden=false" in seen && "lang=en-US" in seen)
        assertEquals(setOf("a", "b", "g", "i"), local.account().claimedIds())
        assertTrue(local.account().claimed.getValue("a").confirmed)
        assertTrue(told().toString(), told().any { it.startsWith("Looted 2 games") })
        // The next check has nothing to do and opens nothing.
        hits.clear(); seen = ""; run(); assertTrue(hits.isEmpty()); assertEquals("", seen)
    }

    @Test fun neverOrdersWhenItCostsMoney() {
        total = "$9.99"
        feed(offer("a", "Epic Games", "https://store.epicgames.com/en-US/p/a", id('a')))
        run(); assertEquals(mapOf("a" to "ended"), last()); assertTrue(hits.isEmpty()); assertTrue(local.account().claimedIds().isEmpty())
    }

    @Test fun aCaptchaIsHandedToThePerson() {
        captcha = true
        feed(offer("a", "Epic Games", "https://store.epicgames.com/en-US/p/a", id('a')))
        run(); assertEquals(mapOf("a" to "needs-you"), last()); assertTrue(hits.isEmpty())
        assertTrue(told().toString(), "Finish Test game a" in told())
    }

    @Test fun signedOutAsksOnceForTheSignIn() {
        signedIn = false
        feed(offer("a", "Epic Games", "https://store.epicgames.com/en-US/p/a", id('a')))
        run(); assertEquals(mapOf("a" to "signed-out"), last()); assertTrue(hits.isEmpty())
        assertTrue(told().toString(), "Sign in to Epic Games" in told())
        signedIn = true; local.updateAuto { it.signedIn("Epic Games", System.currentTimeMillis()) }
        run(); assertEquals("taken right after the sign-in", mapOf("a" to "looted"), last())
    }

    /** Looks at the screen as it is now: the test system otherwise goes on reading a remembered copy after the app has redrawn. */
    private fun look(ui: UiDevice, what: BySelector, ms: Long): UiObject2? {
        val end = System.currentTimeMillis() + ms
        while (true) {
            if (Build.VERSION.SDK_INT >= 34) InstrumentationRegistry.getInstrumentation().uiAutomation.clearCache()
            try { ui.findObject(what)?.let { it.visibleBounds; return it } } catch (e: StaleObjectException) { }   // redrawn while it was read: look again
            if (System.currentTimeMillis() > end) return null
            Thread.sleep(200)
        }
    }

    /** Presses it; when the screen was redrawn between finding and pressing, finds it again. */
    private fun tap(ui: UiDevice, what: BySelector) {
        repeat(3) { try { val o = look(ui, what, 5000); assertNotNull("$what", o); o!!.click(); return } catch (e: StaleObjectException) { } }
        throw AssertionError("redrawn all the time: $what")
    }

    /** The phone's own password manager offers its saved sign-in in the store's form, and SpotLootWin only shows the page. */
    @Test fun thePasswordManagerFillsTheSignInForm() {
        val ui = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val shots = File(ctx.getExternalFilesDir(null), "shots").apply { mkdirs() }
        ui.executeShellCommand("settings put secure autofill_service ${InstrumentationRegistry.getInstrumentation().context.packageName}/${SavedSignIns::class.java.name}")
        ui.executeShellCommand("am start -W -n ${ctx.packageName}/${MainActivity::class.java.name}")
        signedIn = false
        try {
            ctx.startActivity(SignInActivity.intent(ctx, "Epic Games"))
            val field = look(ui, By.clazz("android.widget.EditText"), 30_000)
            assertNotNull(field); assertNotNull("the screen names the password app", ui.findObject(By.textContains("Test Password App")))
            Thread.sleep(1500); tap(ui, By.clazz("android.widget.EditText"))
            val offer = look(ui, By.text("Saved sign-in"), 10_000)
            Thread.sleep(500); ui.takeScreenshot(File(shots, "5-autofill.png"))
            assertNotNull("the password manager's offer", offer)
            tap(ui, By.text("Saved sign-in"))
            assertNotNull(look(ui, By.text("player@example.com"), 5000))
            ui.takeScreenshot(File(shots, "6-filled.png"))
            assertNotNull("both fields reach the page", look(ui, By.textContains("page has 12 letters"), 5000))
        } finally { ui.executeShellCommand("settings delete secure autofill_service"); ui.pressBack(); ui.pressBack() }
    }

    /** The switches on the screen: a store goes on only after its rule was shown. Pictures are kept for the pull request. */
    @Test fun switchesAndSignInScreen() {
        val ui = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val shots = File(ctx.getExternalFilesDir(null), "shots").apply { mkdirs() }
        local.updateAuto { AutoState() }; local.storesPicked = true
        println("start: " + ui.executeShellCommand("am start -W -n ${ctx.packageName}/${MainActivity::class.java.name}"))
        val up = look(ui, By.text("Free now"), 30_000); Thread.sleep(3000)
        ui.takeScreenshot(File(shots, "1-free-now.png"))
        assertNotNull(up)
        tap(ui, By.text("Settings"))
        assertNotNull(look(ui, By.text("Autopilot"), 10_000))
        ui.takeScreenshot(File(shots, "2-off.png"))
        assertEquals("no button that leads nowhere", null, ui.findObject(By.text("Sign in with Google")))
        ui.findObjects(By.checkable(true)).first().click()
        assertNotNull(look(ui, By.text("Loot on Epic Games by itself?"), 5000))
        assertFalse("not on before the rule was read", "Epic Games" in local.auto().on)
        Thread.sleep(500); ui.takeScreenshot(File(shots, "3-rule.png"))
        tap(ui, By.text("Turn on"))
        assertNotNull(look(ui, By.text("Sign in to Epic Games"), 15_000))
        assertTrue("Epic Games" in local.auto().on)
        Thread.sleep(8000); ui.takeScreenshot(File(shots, "4-sign-in.png"))
        ui.pressBack()
    }

    /** The list: search, a game's own page, putting a game away, the light colours, the widget. */
    @Test fun listGamePageAndWidget() {
        val ins = InstrumentationRegistry.getInstrumentation(); val ui = UiDevice.getInstance(ins)
        val shots = File(ctx.getExternalFilesDir(null), "shots").apply { mkdirs() }
        fun shot(n: String) { Thread.sleep(1500); ui.takeScreenshot(File(shots, n)) }
        fun see(t: String) = assertNotNull(t, look(ui, By.textContains(t), 10_000))
        /** Scrolls down to it, as a person would. */
        fun find(t: String): UiObject2 {
            // Down to the end, then back up; well above the keyboard, where a swipe would type.
            val x = ui.displayWidth / 2; val low = ui.displayHeight * 5 / 10; val high = ui.displayHeight * 2 / 10
            repeat(12) { i -> look(ui, By.textContains(t), 2000)?.let { return it }; if (i < 6) ui.swipe(x, low, x, high, 20) else ui.swipe(x, high, x, low, 20) }
            shot("not-found.png")
            throw AssertionError("not on the screen: $t; search says: ${runCatching { look(ui, By.clazz("android.widget.EditText"), 2000)?.text }.getOrNull()}")
        }
        local.storesPicked = true; local.hidden = emptySet(); local.theme = "light"; Slw.choice = "light"; local.feedCheckedAt = System.currentTimeMillis()
        local.saveFeed("""{"offers":[${offer("a", "Epic Games", "https://store.epicgames.com/en-US/p/a", id('a'))},${offer("g", "GOG", "https://www.gog.com/en/game/g")}],
            "upcoming":[{"id":"m","title":"Mystery game","store":"Epic Games","platform":"PC","kind":"game","url":"https://store.epicgames.com/","from":"${Instant.now().plusSeconds(90_000)}"}]}""")
        ctx.startActivity(MainActivity.intent(ctx, "g"))
        try {
            see("Loot it on GOG"); see("Normal price"); shot("7-game-page-light.png")
            ui.pressBack(); see("Coming next"); see("Mystery game"); shot("8-list-light.png")
            find("Search free games"); ui.findObject(By.clazz("android.widget.EditText")).text = "gog"
            if ("mInputShown=true" in ui.executeShellCommand("dumpsys input_method")) ui.pressBack()   // the keyboard closes, the search stays
            Thread.sleep(1500); find("Test game g"); assertEquals("the other game is filtered out", null, ui.findObject(By.text("Test game a"))); shot("8b-search.png")
            ctx.startActivity(MainActivity.intent(ctx, "g")); see("Loot it on GOG"); find("Not interested"); tap(ui, By.textContains("Not interested"))
            find("No free game matches"); assertEquals(setOf("g"), local.hidden)
            find("Show all"); tap(ui, By.textContains("Show all")); find("Test game a")
            assertEquals("not looted by autopilot either", listOf("a"), Autopilot.plan(local).map { it.id })
            ins.runOnMainSync {
                val v = FreeWidget.draw(ctx).apply(ctx, FrameLayout(ctx))
                v.measure(View.MeasureSpec.makeMeasureSpec(700, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(400, View.MeasureSpec.EXACTLY)); v.layout(0, 0, 700, 400)
                assertEquals("1 free game", v.findViewById<TextView>(R.id.head).text.toString()); assertEquals("Test game a", v.findViewById<TextView>(R.id.title1).text.toString())
                val b = Bitmap.createBitmap(700, 400, Bitmap.Config.ARGB_8888); v.draw(Canvas(b)); File(shots, "9-widget.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 90, it) }
            }
        } finally { local.hidden = emptySet(); local.theme = "system"; Slw.choice = "system"; ui.pressBack(); ui.pressBack() }
    }

    /** The same screens in Hebrew, right to left, picked in Settings; then back to English there. */
    @Test fun hebrew() {
        val ui = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val shots = File(ctx.getExternalFilesDir(null), "shots").apply { mkdirs() }
        fun shot(n: String) { Thread.sleep(1500); ui.takeScreenshot(File(shots, n)) }
        fun see(t: String): UiObject2 { val o = look(ui, By.textContains(t), 10_000); assertNotNull(t, o); return o!! }
        local.storesPicked = true; local.feedCheckedAt = System.currentTimeMillis(); local.language = "he"
        feed(offer("a", "Epic Games", "https://store.epicgames.com/en-US/p/a", id('a')), offer("g", "GOG", "https://www.gog.com/en/game/g"))
        ctx.startActivity(MainActivity.intent(ctx, "g"))
        try {
            see("לאיסוף ב-"); shot("he-1-game.png")
            ui.pressBack(); val first = see("חינם עכשיו"); shot("he-2-list.png")
            assertTrue("right to left: the first tab is on the right", first.visibleCenter.x > ui.displayWidth / 2)
            tap(ui, By.textContains("הגדרות")); see("טייס אוטומטי"); shot("he-3-settings.png")
            ui.swipe(ui.displayWidth / 2, ui.displayHeight * 7 / 10, ui.displayWidth / 2, ui.displayHeight * 3 / 10, 20)
            see("English"); shot("he-4-language.png"); tap(ui, By.textContains("English"))
            assertNotNull("English again", look(ui, By.text("Free now"), 10_000))
            assertEquals("en", local.language)
            local.language = "he"; ctx.startActivity(SignInActivity.intent(ctx, "Epic Games")); see("התחברות ל-"); shot("he-5-sign-in.png")
        } finally { local.language = "system"; repeat(3) { ui.pressBack() } }
    }
}

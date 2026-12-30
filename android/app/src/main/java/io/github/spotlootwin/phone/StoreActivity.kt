package io.github.spotlootwin.phone

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import io.github.spotlootwin.core.Claim
import io.github.spotlootwin.core.Offer
import io.github.spotlootwin.core.PageSays
import io.github.spotlootwin.core.RunStop
import io.github.spotlootwin.core.iso
import io.github.spotlootwin.core.planRun
import io.github.spotlootwin.core.readPage
import io.github.spotlootwin.core.tr
import org.json.JSONObject

/**
 * The store's own page inside SpotLootWin, signed in with the store sign-ins kept in the app's own browser storage.
 * The person presses the store's own button, and answers the store's captcha if it shows one; the app never presses
 * or answers anything. For Epic it opens the checkout itself, and all of a run's Epic games share one checkout.
 *
 * The app reads the page every second or two: when the store shows a check, a bar says "Solve Epic's check, then
 * press Place order"; when the store says it took the order, the games are marked Looted by themselves and the run
 * goes on. "I got it" and "Skip" stay for everything else, and leaving a page without an answer asks once.
 *
 * Google refuses its sign-in inside app browsers, so "Browser" opens the same page in the phone's browser.
 */
class StoreActivity : ComponentActivity() {
    private var web: WebView? = null
    private lateinit var stops: List<RunStop>
    private val pos = mutableIntStateOf(0)
    private val asking = mutableStateOf(false)
    private val says = mutableStateOf(PageSays.NOTHING)
    private var looted = 0
    private val tick = Handler(Looper.getMainLooper())

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val feed = Local(this).feed()?.offers.orEmpty().associateBy { it.id }
        val ids = intent.getStringArrayListExtra("ids").orEmpty().ifEmpty { listOfNotNull(intent.getStringExtra("id")) }
        val games = ids.mapNotNull { feed[it] ?: fromExtras(it) }
        stops = planRun(games)
        if (stops.isEmpty()) return finish()
        if (savedInstanceState != null) pos.intValue = savedInstanceState.getInt("pos").coerceIn(0, stops.lastIndex)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (web?.canGoBack() == true) web?.goBack() else asking.value = true }
        })
        if (skipOutside()) return
        setContent {
            SlwTheme {
                val i = pos.intValue
                val g = stops[i]
                Column(Modifier.fillMaxSize().background(Slw.bg).systemBarsPadding().imePadding()) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text((if (stops.size > 1) tr("{0} of {1}", i + 1, stops.size) + " · " else "") + iso(g.title), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(g.store + " · " + tr("press the store's own button"), color = Slw.dim, fontSize = 12.sp)
                        }
                        TextButton(onClick = { openOutside(web?.url ?: g.url) }) { Text(tr("Browser"), color = Slw.spot) }
                        if (stops.size > 1) TextButton(onClick = { next() }) { Text(tr("Skip"), color = Slw.dim) }
                        Button(onClick = { gotIt(g) }, colors = ButtonDefaults.buttonColors(containerColor = Slw.loot, contentColor = Slw.on)) { Text(tr("I got it"), fontWeight = FontWeight.Bold) }
                    }
                    if (says.value == PageSays.CAPTCHA) Text(
                        if (g.store == "Epic Games") tr("Epic wants to check you are a person. Answer its check, then press Place order.") else tr("{0} wants to check you are a person. Answer its check, then press the store's button.", g.store),
                        color = Slw.on, fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.fillMaxWidth().background(Slw.spot).padding(horizontal = 12.dp, vertical = 8.dp),
                    )
                    StorePage(g.url)
                }
                if (asking.value) AlertDialog(
                    onDismissRequest = { asking.value = false },
                    title = { Text(if (g.games.size == 1) tr("Did you get {0}?", g.games[0].title) else tr("Did you get them?")) },
                    text = { Text(tr("Say so and it moves to Looted. The store's own page decides; SpotLootWin never presses its buttons.")) },
                    confirmButton = { Button(onClick = { asking.value = false; gotIt(g) }, colors = ButtonDefaults.buttonColors(containerColor = Slw.loot, contentColor = Slw.on)) { Text(tr("Got it")) } },
                    dismissButton = { TextButton(onClick = { asking.value = false; next() }) { Text(tr("Not yet")) } },
                )
            }
        }
        tick.post(watch)
    }

    /** A game from a notification whose offer is not in the saved list (yet): the notification carries enough. */
    private fun fromExtras(id: String): Offer? {
        if (intent.getStringExtra("id") != id) return null
        val url = intent.getStringExtra("url")?.takeIf { it.startsWith("https://") } ?: return null
        return Offer(id, intent.getStringExtra("title") ?: "", intent.getStringExtra("store") ?: "", "PC", "game", url, null, null,
            intent.getDoubleExtra("price", 0.0), intent.getStringExtra("cur") ?: "€", null, null, "official", false, emptyList())
    }

    /** Android games: the Play Store app does it better than a page. Opens it and moves on. */
    private fun skipOutside(): Boolean {
        while (Uri.parse(stops[pos.intValue].url).host == "play.google.com") {
            openOutside(stops[pos.intValue].url)
            if (pos.intValue == stops.lastIndex) { finish(); return true }
            pos.intValue++
        }
        return false
    }

    /** Reads the store's page now and then: a check to answer, or the store saying it took the order. */
    private val watch: Runnable = object : Runnable {
        override fun run() {
            val w = web
            val stop = stops.getOrNull(pos.intValue)
            if (w != null && stop != null) w.evaluateJavascript(PAGE_JS) { raw ->
                val j = runCatching { JSONObject(JSONObject("{\"v\":$raw}").getString("v")) }.getOrNull() ?: return@evaluateJavascript
                val now = readPage(stop.store, j.optString("t"), j.optBoolean("c"))
                if (now == PageSays.TOOK_IT && says.value != PageSays.TOOK_IT && stops.getOrNull(pos.intValue) === stop) {
                    says.value = PageSays.TOOK_IT
                    Toast.makeText(this@StoreActivity, tr("{0} took it. Looted", stop.store), Toast.LENGTH_SHORT).show()
                    tick.postDelayed({ if (stops.getOrNull(pos.intValue) === stop) gotIt(stop) }, 1500)
                } else if (now != PageSays.TOOK_IT) says.value = now
            }
            tick.postDelayed(this, 1500)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Composable
    private fun StorePage(url: String) {
        AndroidView(modifier = Modifier.fillMaxSize(), factory = { ctx ->
            WebView(ctx).apply {
                layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                CookieManager.getInstance().setAcceptCookie(true)
                CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                        val u = request.url
                        if (u.scheme == "https" && u.host != "play.google.com") return false
                        if (u.scheme == "http") return true                       // stores are https; drop the rest
                        openOutside(u.toString()); return true               // store apps, Play Store, mail links
                    }
                }
                loadUrl(url)
                web = this
            }
        }, update = { v -> if (v.tag != url) { if (v.tag != null) { v.clearHistory(); v.loadUrl(url) }; v.tag = url } })
    }

    private fun gotIt(stop: RunStop) {
        val local = Local(this)
        val now = System.currentTimeMillis()
        local.update { a ->
            stop.games.fold(a) { acc, o -> acc.withClaim(o.id, Claim(t = o.title, s = o.store, p = o.price ?: 0.0, c = o.cur ?: "€", at = now, u = now, by = local.deviceId)).withNeedDone(o.id, now) }
        }
        if (local.syncOn) CheckWorker.syncSoon(this)
        looted += stop.games.size
        FreeWidget.refresh(this)
        next()
    }

    private fun next() {
        says.value = PageSays.NOTHING
        if (pos.intValue >= stops.lastIndex) {
            Toast.makeText(this, when {
                looted == 1 && stops.size == 1 -> tr("Looted. It's in your store account")
                looted > 0 -> tr("Run done: {0} looted", looted)
                else -> tr("Nothing looted this time")
            }, Toast.LENGTH_SHORT).show()
            finish(); return
        }
        pos.intValue++
        skipOutside()
    }

    private fun openOutside(url: String) {
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            .onFailure { Toast.makeText(this, tr("No app can open this link"), Toast.LENGTH_SHORT).show() }
    }

    override fun onSaveInstanceState(outState: Bundle) { super.onSaveInstanceState(outState); outState.putInt("pos", pos.intValue) }
    override fun onPause() { super.onPause(); CookieManager.getInstance().flush() }
    override fun onDestroy() { tick.removeCallbacksAndMessages(null); web?.destroy(); web = null; super.onDestroy() }

    companion object {
        /** Reads only: the page's text and whether it shows a challenge frame. It presses nothing. */
        private const val PAGE_JS = """(function(){try{var t=(document.body&&document.body.innerText||'').slice(0,20000);var c=!!document.querySelector('iframe[src*="hcaptcha.com"],iframe[src*="recaptcha"],iframe[src*="challenges.cloudflare.com"],iframe[src*="talon"],#h_captcha_challenge_checkout_free_prod iframe');return JSON.stringify({t:t,c:c});}catch(e){return '{}';}})()"""

        fun intent(context: Context, o: Offer): Intent = Intent(context, StoreActivity::class.java)
            .putExtra("id", o.id).putExtra("url", o.url).putExtra("title", o.title).putExtra("store", o.store)
            .putExtra("price", o.price ?: 0.0).putExtra("cur", o.cur ?: "€")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        /** A loot run through these games, in this order (Epic's games share one checkout). */
        fun run(context: Context, list: List<Offer>): Intent = Intent(context, StoreActivity::class.java)
            .putStringArrayListExtra("ids", ArrayList(list.map { it.id }))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        /** A game handed over by another device, by id only. */
        fun forId(context: Context, id: String, title: String, store: String): Intent = Intent(context, StoreActivity::class.java)
            .putStringArrayListExtra("ids", arrayListOf(id)).putExtra("title", title).putExtra("store", store)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}

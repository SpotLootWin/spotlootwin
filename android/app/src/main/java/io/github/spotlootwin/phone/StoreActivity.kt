package io.github.spotlootwin.phone

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import io.github.spotlootwin.core.Claim
import io.github.spotlootwin.core.Offer

/**
 * The store's own page inside SpotLootWin, signed in with the store sign-ins kept in the app's own browser storage.
 * The user presses the store's own button; nothing is pressed for them. "I got it" records the game as marked by the
 * user (not confirmed by the store) in the shared account file.
 *
 * A loot run is the same screen with a queue: "I got it" or "Skip" goes straight on to the next game, so a whole
 * week of free games is a few taps. Leaving a page without an answer asks "Did you get it?" once.
 *
 * Google refuses its sign-in inside app browsers, so "Browser" opens the same page in the phone's browser.
 */
class StoreActivity : ComponentActivity() {
    private var web: WebView? = null
    private lateinit var queue: List<Item>
    private val pos = mutableIntStateOf(0)
    private val asking = mutableStateOf(false)
    private var looted = 0

    /** One game of the run: from the saved list, or from the notification's own extras. */
    data class Item(val id: String, val url: String, val title: String, val store: String, val price: Double, val cur: String)

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val feed = Local(this).feed()?.offers.orEmpty().associateBy { it.id }
        val ids = intent.getStringArrayListExtra("ids").orEmpty()
        queue = if (ids.isNotEmpty()) ids.mapNotNull { feed[it]?.let(::item) }
        else listOfNotNull(intent.getStringExtra("id")?.let { id ->
            val url = intent.getStringExtra("url")?.takeIf { it.startsWith("https://") } ?: return@let null
            Item(id, url, intent.getStringExtra("title") ?: "", intent.getStringExtra("store") ?: "", intent.getDoubleExtra("price", 0.0), intent.getStringExtra("cur") ?: "€")
        })
        if (queue.isEmpty()) return finish()
        if (savedInstanceState != null) pos.intValue = savedInstanceState.getInt("pos").coerceIn(0, queue.lastIndex)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (web?.canGoBack() == true) web?.goBack() else asking.value = true }
        })
        if (skipOutside()) return
        setContent {
            SlwTheme {
                val i = pos.intValue
                val g = queue[i]
                Column(Modifier.fillMaxSize().background(Slw.bg).systemBarsPadding()) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text((if (queue.size > 1) "${i + 1} of ${queue.size} · " else "") + g.title, color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text("${g.store} · press the store's own button", color = Slw.dim, fontSize = 12.sp)
                        }
                        TextButton(onClick = { openOutside(web?.url ?: g.url) }) { Text("Browser", color = Slw.spot) }
                        if (queue.size > 1) TextButton(onClick = { next() }) { Text("Skip", color = Slw.dim) }
                        Button(onClick = { gotIt(g) }, colors = ButtonDefaults.buttonColors(containerColor = Slw.loot, contentColor = Color.Black)) { Text("I got it", fontWeight = FontWeight.Bold) }
                    }
                    StorePage(g.url)
                }
                if (asking.value) AlertDialog(
                    onDismissRequest = { asking.value = false },
                    title = { Text("Did you get ${g.title}?") },
                    text = { Text("Say so and it moves to Looted. The store's own page decides; SpotLootWin never presses its buttons.") },
                    confirmButton = { Button(onClick = { asking.value = false; gotIt(g) }, colors = ButtonDefaults.buttonColors(containerColor = Slw.loot, contentColor = Color.Black)) { Text("Got it") } },
                    dismissButton = { TextButton(onClick = { asking.value = false; next() }) { Text("Not yet") } },
                )
            }
        }
    }

    private fun item(o: Offer) = Item(o.id, o.url, o.title, o.store, o.price ?: 0.0, o.cur ?: "€")

    /** Android games: the Play Store app does it better than a page. Opens it and moves on. */
    private fun skipOutside(): Boolean {
        while (Uri.parse(queue[pos.intValue].url).host == "play.google.com") {
            openOutside(queue[pos.intValue].url)
            if (pos.intValue == queue.lastIndex) { finish(); return true }
            pos.intValue++
        }
        return false   // the page follows pos by itself
    }

    @SuppressLint("SetJavaScriptEnabled")
    @androidx.compose.runtime.Composable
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

    private fun gotIt(it: Item) {
        val local = Local(this)
        val now = System.currentTimeMillis()
        local.update { a -> a.withClaim(it.id, Claim(t = it.title, s = it.store, p = it.price, c = it.cur, at = now, u = now, by = local.deviceId)) }
        if (local.syncOn) CheckWorker.syncSoon(this)
        looted++
        next()
    }

    private fun next() {
        if (pos.intValue >= queue.lastIndex) {
            Toast.makeText(this, when {
                queue.size == 1 && looted == 1 -> "Looted. Marked by you"
                looted > 0 -> "Run done: $looted looted"
                else -> "Nothing looted this time"
            }, Toast.LENGTH_SHORT).show()
            finish(); return
        }
        pos.intValue++
        skipOutside()
    }

    private fun openOutside(url: String) {
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            .onFailure { Toast.makeText(this, "No app can open this link", Toast.LENGTH_SHORT).show() }
    }

    override fun onSaveInstanceState(outState: Bundle) { super.onSaveInstanceState(outState); outState.putInt("pos", pos.intValue) }
    override fun onPause() { super.onPause(); CookieManager.getInstance().flush() }
    override fun onDestroy() { web?.destroy(); web = null; super.onDestroy() }

    companion object {
        fun intent(context: Context, o: Offer): Intent = Intent(context, StoreActivity::class.java)
            .putExtra("id", o.id).putExtra("url", o.url).putExtra("title", o.title).putExtra("store", o.store)
            .putExtra("price", o.price ?: 0.0).putExtra("cur", o.cur ?: "€")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        /** A loot run through these games, in this order. */
        fun run(context: Context, list: List<Offer>): Intent = Intent(context, StoreActivity::class.java)
            .putStringArrayListExtra("ids", ArrayList(list.map { it.id }))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}

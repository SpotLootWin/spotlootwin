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
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import io.github.spotlootwin.core.Claim
import io.github.spotlootwin.core.Offer

/**
 * The store's own page inside SpotLootWin, signed in with the store sign-ins kept in the app's own browser storage.
 * The user presses the store's own button; nothing is clicked for them. "I got it" records the game as marked by
 * the user (not confirmed by the store) in the shared account file.
 *
 * Google refuses its sign-in inside app browsers, so "Open in browser" is always there as the way out.
 */
class StoreActivity : ComponentActivity() {
    private var web: WebView? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = intent.getStringExtra("id") ?: return finish()
        val url = intent.getStringExtra("url")?.takeIf { it.startsWith("https://") } ?: return finish()
        val title = intent.getStringExtra("title") ?: ""
        val store = intent.getStringExtra("store") ?: ""
        // Android games: the Play Store app does it better than a page.
        if (Uri.parse(url).host == "play.google.com") { openOutside(url); finish(); return }
        // Back goes back in the store page first.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { web?.takeIf { it.canGoBack() }?.goBack() ?: finish() }
        })
        setContent {
            SlwTheme {
                Column(Modifier.fillMaxSize().background(Slw.bg).systemBarsPadding()) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(title, color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text("$store · press the store's own button", color = Slw.dim, fontSize = 12.sp)
                        }
                        TextButton(onClick = { openOutside(web?.url ?: url) }) { Text("Browser", color = Slw.spot) }
                        Button(onClick = { gotIt(id) }, colors = ButtonDefaults.buttonColors(containerColor = Slw.loot)) { Text("I got it") }
                    }
                    StorePage(url) { web = it }
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Composable
    private fun StorePage(url: String, onView: (WebView) -> Unit) {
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
                onView(this)
            }
        })
    }

    private fun gotIt(id: String) {
        val local = Local(this)
        val now = System.currentTimeMillis()
        val e = intent
        local.update { it.withClaim(id, Claim(t = e.getStringExtra("title") ?: id, s = e.getStringExtra("store") ?: "", p = e.getDoubleExtra("price", 0.0), c = e.getStringExtra("cur") ?: "€", at = now, u = now, by = local.deviceId)) }
        if (local.syncOn) CheckWorker.syncSoon(this)
        Toast.makeText(this, "Looted. Marked by you", Toast.LENGTH_SHORT).show()
        finish()
    }

    private fun openOutside(url: String) {
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            .onFailure { Toast.makeText(this, "No app can open this link", Toast.LENGTH_SHORT).show() }
    }

    override fun onPause() { super.onPause(); CookieManager.getInstance().flush() }
    override fun onDestroy() { web?.destroy(); web = null; super.onDestroy() }


    companion object {
        fun intent(context: Context, o: Offer): Intent = Intent(context, StoreActivity::class.java)
            .putExtra("id", o.id).putExtra("url", o.url).putExtra("title", o.title).putExtra("store", o.store)
            .putExtra("price", o.price ?: 0.0).putExtra("cur", o.cur ?: "€")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}

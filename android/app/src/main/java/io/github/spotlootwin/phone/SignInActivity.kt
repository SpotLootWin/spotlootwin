package io.github.spotlootwin.phone

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.compose.ui.graphics.toArgb
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import io.github.spotlootwin.core.AUTO_STORES
import io.github.spotlootwin.core.StorePage
import io.github.spotlootwin.core.Stores
import io.github.spotlootwin.core.signInUrl
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

/**
 * One store's own sign-in page. SpotLootWin never sees or keeps the password: the store keeps the phone signed in with
 * its cookies, and Android's own password manager can fill the form. The screen closes by itself once the store says
 * the user is signed in, and autopilot starts.
 */
class SignInActivity : ComponentActivity() {
    private var web: WebView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val store = intent.getStringExtra("store")?.takeIf { it in AUTO_STORES } ?: return finish()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (web?.canGoBack() == true) web?.goBack() else finish() }
        })
        setContentView(screen(store))
        lifecycleScope.launch {
            val stores = Stores(object : StorePage {
                override suspend fun open(url: String) {}
                override suspend fun js(code: String): JsonElement? {
                    val a = CompletableDeferred<String?>()
                    (web ?: return null).evaluateJavascript(code) { a.complete(it) }
                    return withTimeoutOrNull(8000) { a.await() }?.let { runCatching { Json.parseToJsonElement(it) }.getOrNull() }
                }
            })
            while (true) {
                delay(2000)
                if (stores.signedInHere(store) != true) continue
                CookieManager.getInstance().flush()
                Local(this@SignInActivity).updateAuto { it.signedIn(store, System.currentTimeMillis()) }
                CheckWorker.lootSoon(this@SignInActivity)
                Toast.makeText(this@SignInActivity, "Signed in to $store", Toast.LENGTH_SHORT).show()
                finish(); break
            }
        }
    }

    /**
     * Plain Android views, not Compose: Compose describes its own fields to the phone's password manager and leaves out
     * a web page inside it, so no saved sign-in was ever offered here (30 Dec 2026).
     */
    private fun screen(store: String): View {
        val d = resources.displayMetrics.density
        fun px(dp: Int) = (dp * d).toInt()
        fun text(t: String, size: Float, color: androidx.compose.ui.graphics.Color, bold: Boolean = false) = TextView(this).apply {
            text = t; textSize = size; setTextColor(color.toArgb()); if (bold) setTypeface(typeface, Typeface.BOLD)
        }
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(Slw.bg.toArgb()) }
        // Room for the status bar, the navigation bar and the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(col) { v, i ->
            val r = i.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(r.left, r.top, r.right, r.bottom); WindowInsetsCompat.CONSUMED
        }
        col.addView(text("Sign in to $store", 18f, Slw.text, bold = true).apply { setPadding(px(16), px(12), px(16), px(2)) })
        col.addView(text("Use the email and password of your $store account. \"Continue with Google\" does not work here, because Google blocks it inside apps. SpotLootWin does not save your password.", 13f, Slw.dim).apply { setPadding(px(16), 0, px(16), px(4)) })
        // Which password manager fills forms is the phone's own setting. SpotLootWin can only open it.
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(px(8), 0, px(8), px(4)) }
        fun link(t: String, go: () -> Unit) = row.addView(text(t, 14f, Slw.spot, bold = true).apply { setPadding(px(8), px(10), px(12), px(10)); setOnClickListener { go() } })
        link("Choose password app") {
            // The first is Android 14 and later, the second older phones.
            val tries = listOf(Intent("android.settings.CREDENTIAL_PROVIDER"), Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE).setData(Uri.parse("package:com.google.android.gms")), Intent(Settings.ACTION_SETTINGS))
            if (tries.none { runCatching { startActivity(it) }.isSuccess }) Toast.makeText(this, "Open the phone's settings and search for \"autofill\"", Toast.LENGTH_LONG).show()
        }
        link("Copy it from Google") {
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://passwords.google.com/")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                .onFailure { Toast.makeText(this, "No browser can open your Google passwords", Toast.LENGTH_SHORT).show() }
        }
        col.addView(row)
        col.addView(page(this, signInUrl(store)), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        return col
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun page(ctx: Context, url: String) = WebView(ctx).apply {
        layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_YES
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
        webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = request.url.scheme != "https"
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = OffscreenPage.standIn?.invoke(request)
        }
        loadUrl(url)
        web = this
    }

    override fun onDestroy() { web?.destroy(); web = null; super.onDestroy() }

    companion object {
        fun intent(context: Context, store: String): Intent = Intent(context, SignInActivity::class.java).putExtra("store", store).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}

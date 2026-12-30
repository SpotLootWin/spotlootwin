package io.github.spotlootwin.phone

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.View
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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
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
        setContent {
            SlwTheme {
                Column(Modifier.fillMaxSize().background(Slw.bg).systemBarsPadding().imePadding()) {
                    Text("Sign in to $store", color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 18.sp, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp))
                    Text(
                        "Use the email and password of your $store account. \"Continue with Google\" does not work here, because Google blocks it inside apps. SpotLootWin does not save your password.",
                        color = Slw.dim, fontSize = 13.sp, modifier = Modifier.padding(16.dp, 4.dp, 16.dp, 10.dp),
                    )
                    AndroidView(modifier = Modifier.fillMaxSize(), factory = { page(it, signInUrl(store)) })
                }
            }
        }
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

package io.github.spotlootwin.phone

import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.view.autofill.AutofillManager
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.lifecycleScope
import io.github.spotlootwin.core.AUTO_STORES
import io.github.spotlootwin.core.StorePage
import io.github.spotlootwin.core.Stores
import io.github.spotlootwin.core.isGoogleSignIn
import io.github.spotlootwin.core.passwordUrl
import io.github.spotlootwin.core.signInUrl
import io.github.spotlootwin.core.tr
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
                    Text(tr("Sign in to {0}", store), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 18.sp, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp))
                    Text(
                        tr("Use your {0} email and password. The Google button does not work inside apps. SpotLootWin does not save your password.", store),
                        color = Slw.dim, fontSize = 13.sp, modifier = Modifier.padding(16.dp, 4.dp, 16.dp, 10.dp),
                    )
                    val app = passwordApp.value
                    Text(
                        when {
                            app == null -> tr("No password app is switched on in this phone, so no saved password can show up here. Choose Google for the ones saved in Chrome, or Edge.")
                            app.isEmpty() -> tr("Tap the email field: your phone's password app offers what it has saved.")
                            else -> tr("Your phone fills passwords from: {0}. Ones saved in Chrome need Google, ones saved in Edge need Edge.", app)
                        },
                        color = if (app == null) Slw.loot else Slw.text, fontSize = 13.sp, modifier = Modifier.padding(16.dp, 0.dp, 16.dp, 4.dp),
                    )
                    Row(Modifier.padding(horizontal = 6.dp)) {
                        TextButton(onClick = { choosePasswordApp() }) { Text(tr("Choose password app"), color = Slw.spot) }
                        TextButton(onClick = { openGooglePasswords() }) { Text(tr("Copy it from Google"), color = Slw.spot) }
                    }
                    passwordUrl(store)?.let { url ->
                        TextButton(onClick = { gettingPassword.value = !gettingPassword.value; web?.loadUrl(if (gettingPassword.value) url else signInUrl(store)) }, modifier = Modifier.padding(horizontal = 6.dp)) {
                            Text(if (gettingPassword.value) tr("Back to sign in") else tr("No password, or used Google? Get one by email"), color = Slw.spot)
                        }
                    }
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
                Toast.makeText(this@SignInActivity, tr("Signed in to {0}", store), Toast.LENGTH_SHORT).show()
                finish(); break
            }
        }
    }

    /** Which password app fills forms is the phone's own setting: SpotLootWin can only see that there is none, and open it. */
    private val gettingPassword = mutableStateOf(false)
    private val passwordApp = mutableStateOf<String?>("")
    override fun onResume() { super.onResume(); passwordApp.value = findPasswordApp() }

    /** The name of the phone's password app, "" when Android does not tell which one it is, null when there is none. */
    private fun findPasswordApp(): String? {
        if (getSystemService(AutofillManager::class.java)?.isEnabled != true) return null
        return runCatching {
            val c = ComponentName.unflattenFromString(Settings.Secure.getString(contentResolver, "autofill_service"))!!
            packageManager.getServiceInfo(c, 0).loadLabel(packageManager).toString()
        }.getOrDefault("")
    }

    private fun choosePasswordApp() {
        // The first is Android 14 and later, the second older phones.
        val tries = listOf(Intent("android.settings.CREDENTIAL_PROVIDER"), Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE).setData(Uri.parse("package:com.google.android.gms")), Intent(Settings.ACTION_SETTINGS))
        if (tries.none { runCatching { startActivity(it) }.isSuccess }) Toast.makeText(this, tr("Open the phone's settings and search for \"autofill\""), Toast.LENGTH_LONG).show()
    }
    private fun openGooglePasswords() {
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://passwords.google.com/")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            .onFailure { Toast.makeText(this, tr("No browser can open your Google passwords"), Toast.LENGTH_SHORT).show() }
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
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.isForMainFrame && isGoogleSignIn(request.url.toString())) {
                    Toast.makeText(ctx, tr("Google sign-in does not work inside apps. Use your email and password for this store."), Toast.LENGTH_LONG).show()
                    return true
                }
                return request.url.scheme != "https"
            }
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

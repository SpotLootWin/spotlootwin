package io.github.spotlootwin.phone

import android.annotation.SuppressLint
import android.app.Presentation
import android.content.Context
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import io.github.spotlootwin.core.StorePage
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import java.util.Locale

/**
 * A store page nobody sees, for autopilot. It uses the store sign-ins made inside SpotLootWin (the app's own browser
 * storage). The page is shown on a small display that exists only in memory, because Android slows down or never
 * draws a page that is on no display, and store pages wait for being drawn.
 */
class OffscreenPage(context: Context) : StorePage {
    // The page scripts read the stores' English words, so the stores are asked for English whatever the phone speaks.
    private val ctx = context.applicationContext.createConfigurationContext(Configuration(context.resources.configuration).apply { setLocale(Locale.US) })
    private var web: WebView? = null
    private var images: ImageReader? = null
    private var display: VirtualDisplay? = null
    private var stage: Presentation? = null

    override suspend fun open(url: String) = withContext(Dispatchers.Main) {
        if (!url.startsWith("https://")) return@withContext
        val w = web ?: create().also { web = it }
        // The old page answers until the new one arrives: mark it, and wait for a page without the mark.
        ask(w, "window.__slwOld=true")
        w.loadUrl(url)
        for (i in 1..120) { delay(250); if (web == null || ask(w, "!window.__slwOld&&location.href!=='about:blank'") == "true") break }
    }

    override suspend fun js(code: String): JsonElement? = withContext(Dispatchers.Main) {
        val w = web ?: return@withContext null
        ask(w, code)?.let { runCatching { Json.parseToJsonElement(it) }.getOrNull() }
    }

    private suspend fun ask(w: WebView, code: String): String? {
        val answer = CompletableDeferred<String?>()
        w.evaluateJavascript(code) { answer.complete(it) }
        return withTimeoutOrNull(8000) { answer.await() }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun create(): WebView {
        val w = WebView(ctx)
        w.settings.javaScriptEnabled = true
        w.settings.domStorageEnabled = true
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, true)
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = request.url.scheme != "https"
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? = standIn?.invoke(request)
            // Without this, Android closes the whole app when it needs the page's memory.
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean { drop(); return true }
        }
        val dm = ctx.resources.displayMetrics
        val wide = (412 * dm.density).toInt(); val high = (900 * dm.density).toInt()
        runCatching {
            val r = ImageReader.newInstance(wide, high, PixelFormat.RGBA_8888, 2)
            r.setOnImageAvailableListener({ runCatching { it.acquireLatestImage()?.close() } }, null)
            images = r
            val d = ctx.getSystemService(DisplayManager::class.java).createVirtualDisplay("slw-autopilot", wide, high, dm.densityDpi, r.surface, 0)
            display = d
            stage = Presentation(ctx, d.display).apply { setContentView(w, ViewGroup.LayoutParams(wide, high)); show() }
        }.onFailure {
            (w.parent as? ViewGroup)?.removeView(w)
            w.measure(View.MeasureSpec.makeMeasureSpec(wide, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(high, View.MeasureSpec.EXACTLY))
            w.layout(0, 0, wide, high)
        }
        w.onResume()
        return w
    }

    private fun drop() {
        val w = web; web = null
        runCatching { stage?.dismiss() }; stage = null
        (w?.parent as? ViewGroup)?.removeView(w)
        runCatching { w?.destroy() }
        runCatching { display?.release() }; display = null
        runCatching { images?.close() }; images = null
    }

    fun close() { CookieManager.getInstance().flush(); drop() }

    companion object {
        /** Tests put stand-in store pages here. Always null in the app. */
        @Volatile internal var standIn: ((WebResourceRequest) -> WebResourceResponse?)? = null
    }
}

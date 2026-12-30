package io.github.spotlootwin.phone

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.CalendarContract
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import io.github.spotlootwin.core.Claim
import io.github.spotlootwin.core.Offer
import io.github.spotlootwin.core.leftText
import io.github.spotlootwin.core.worthText
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/** A date and time as this phone writes them. */
fun whenText(t: Instant): String = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).format(t.atZone(ZoneId.systemDefault()))

/** Everything known about one free game, and everything one can do with it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun GamePage(local: Local, o: Offer, close: () -> Unit, reload: () -> Unit) {
    val ctx = LocalContext.current
    val now = Instant.now()
    val got = local.account().claimed[o.id]?.takeIf { !it.gone }
    val ahead = o.from?.isAfter(now) == true
    val hidden = o.id in local.hidden
    Column(Modifier.fillMaxSize().background(Slw.bg).statusBarsPadding().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = close) { Icon(painterResource(R.drawable.ic_back), "Back", tint = Slw.text) }
            Text(o.title, color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 18.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            IconButton(onClick = { share(ctx, o) }) { Icon(painterResource(R.drawable.ic_share), "Share", tint = Slw.text) }
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Slw.line)) {
                if (o.img != null) AsyncImage(model = o.img, contentDescription = "Picture of ${o.title}", contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            }
            Column(Modifier.padding(16.dp)) {
                Text(o.title, color = Slw.text, fontWeight = FontWeight.Black, fontSize = 24.sp)
                Text(
                    when { got != null -> if (got.confirmed) "In your ${o.store} library" else "Looted"; ahead -> "Free from ${whenText(o.from!!)}"; o.to != null -> "Free until ${whenText(o.to!!)} · ${leftText(o, now)}"; else -> "Free, no end date given" },
                    color = if (got != null) Slw.win else Slw.loot, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, modifier = Modifier.padding(top = 4.dp),
                )
                o.needs?.let { Text("$it to get it", color = Slw.loot, fontSize = 14.sp) }
                Spacer(Modifier.height(14.dp))
                for ((k, v) in listOfNotNull(
                    "Store" to o.store,
                    worthText(listOf(o)).takeIf { it.isNotEmpty() }?.let { "Normal price" to it },
                    o.rating?.let { "Rating" to "$it/100" + (o.ratingFrom?.let { f -> " · $f" } ?: "") },
                    o.genres.takeIf { it.isNotEmpty() }?.let { "Genre" to it.take(4).joinToString(", ") },
                    o.modes?.let { "Plays as" to it },
                    o.developer?.let { "Made by" to it },
                    o.released?.let { "Released" to (runCatching { LocalDate.parse(it).format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)) }.getOrDefault(it)) },
                )) Row(Modifier.padding(vertical = 3.dp)) {
                    Text(k, color = Slw.dim, fontSize = 14.sp, modifier = Modifier.width(110.dp))
                    Text(v, color = Slw.text, fontSize = 14.sp, modifier = Modifier.weight(1f))
                }
                o.desc?.takeIf { it.isNotBlank() && it != o.title }?.let { Text(it, color = Slw.text, fontSize = 15.sp, lineHeight = 22.sp, modifier = Modifier.padding(top = 14.dp)) }
            }
            if (o.shots.isNotEmpty()) LazyRow(contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                items(o.shots) { AsyncImage(model = it, contentDescription = "Screenshot", contentScale = ContentScale.Crop, modifier = Modifier.width(280.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(12.dp)).background(Slw.line)) }
            }
            FlowRow(Modifier.padding(12.dp, 10.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (got == null && !ahead) TextButton(onClick = { markLooted(ctx, local, o); reload() }) { Text("I have it already", color = Slw.spot) }
                if (got != null && !got.confirmed) TextButton(onClick = {
                    local.update { it.withoutClaim(o.id, System.currentTimeMillis(), local.deviceId) }
                    if (local.syncOn) CheckWorker.syncSoon(ctx)
                    FreeWidget.refresh(ctx); reload()
                }) { Text("Not looted yet", color = Slw.spot) }
                if ((ahead || o.to != null) && got == null) TextButton(onClick = { remind(ctx, o, ahead) }) { Text("Add to calendar", color = Slw.spot) }
                TextButton(onClick = { local.hidden = if (hidden) local.hidden - o.id else local.hidden + o.id; FreeWidget.refresh(ctx); reload(); if (!hidden) close() }) { Text(if (hidden) "Show it again" else "Not interested", color = Slw.spot) }
                TextButton(onClick = { open(ctx, o.url) }) { Text("Store page in browser", color = Slw.spot) }
                TextButton(onClick = { report(ctx, o) }) { Text("Something is wrong", color = Slw.dim) }
            }
        }
        if (got == null && !ahead) Button(
            onClick = { ctx.startActivity(StoreActivity.intent(ctx, o)) }, modifier = Modifier.fillMaxWidth().padding(16.dp, 8.dp).height(52.dp), shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(containerColor = Slw.loot, contentColor = Slw.on),
        ) { Text("Loot it on ${o.store}", fontWeight = FontWeight.Black, fontSize = 17.sp) }
        else if (ahead) OutlinedButton(onClick = { remind(ctx, o, true) }, modifier = Modifier.fillMaxWidth().padding(16.dp, 8.dp).height(52.dp), shape = RoundedCornerShape(12.dp)) { Text("Remind me when it starts", color = Slw.text) }
    }
}

internal fun markLooted(ctx: Context, local: Local, o: Offer) {
    val now = System.currentTimeMillis()
    local.update { it.withClaim(o.id, Claim(t = o.title, s = o.store, p = o.price ?: 0.0, c = o.cur ?: "€", at = now, u = now, by = local.deviceId)).withNeedDone(o.id, now) }
    if (local.syncOn) CheckWorker.syncSoon(ctx)
    FreeWidget.refresh(ctx)
}

private fun start(ctx: Context, i: Intent, no: String) { runCatching { ctx.startActivity(i) }.onFailure { Toast.makeText(ctx, no, Toast.LENGTH_SHORT).show() } }
internal fun open(ctx: Context, url: String) = start(ctx, Intent(Intent.ACTION_VIEW, Uri.parse(url)), "No app can open this link")
internal fun shareText(ctx: Context, text: String) = start(ctx, Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null), "Nothing to share with")
private fun share(ctx: Context, o: Offer) = shareText(ctx, "${o.title} is free on ${o.store}" + (o.to?.let { " until ${whenText(it)}" } ?: "") + ": ${o.url}")

/** Opens the calendar with the entry filled in; the user saves it there. */
private fun remind(ctx: Context, o: Offer, begins: Boolean) {
    val at = (if (begins) o.from else o.to?.minusSeconds(3 * 3600))?.toEpochMilli() ?: return
    start(ctx, Intent(Intent.ACTION_INSERT).setData(CalendarContract.Events.CONTENT_URI)
        .putExtra(CalendarContract.Events.TITLE, if (begins) "Free on ${o.store}: ${o.title}" else "Last chance to loot ${o.title} (${o.store})")
        .putExtra(CalendarContract.Events.DESCRIPTION, o.url)
        .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, at).putExtra(CalendarContract.EXTRA_EVENT_END_TIME, at + 1_800_000), "No calendar app on this phone")
}

/** A filled-in report on the project's page. The user reads it and sends it there. */
internal fun report(ctx: Context, o: Offer?) {
    val version = ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName
    val title = if (o != null) "Wrong listing: ${o.title} (${o.store})" else "Android app: "
    val body = (if (o != null) "Game: ${o.title}\nStore: ${o.store}\nLink: ${o.url}\n\n" else "") + "What is wrong:\n\n\nAndroid app $version"
    open(ctx, "https://github.com/SpotLootWin/spotlootwin/issues/new?title=${Uri.encode(title)}&body=${Uri.encode(body)}")
}

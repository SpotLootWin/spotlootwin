package io.github.spotlootwin.phone

import android.Manifest
import android.os.Build
import android.os.Bundle
import android.text.format.DateUtils
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.google.android.gms.auth.api.identity.Identity
import io.github.spotlootwin.core.Offer
import io.github.spotlootwin.core.leftText
import io.github.spotlootwin.core.lootQueue
import io.github.spotlootwin.core.phoneOffers
import io.github.spotlootwin.core.worthText
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant

class MainActivity : ComponentActivity() {
    /** Bumped whenever the screen should re-read what is saved (back from a store page, a check finished). */
    private val tick = mutableIntStateOf(0)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 33) registerForActivityResult(ActivityResultContracts.RequestPermission()) {}.launch(Manifest.permission.POST_NOTIFICATIONS)
        setContent { SlwTheme { Home(tick.intValue) { tick.intValue++ } } }
    }

    override fun onResume() { super.onResume(); tick.intValue++ }
}

@Composable
private fun Home(tick: Int, reload: () -> Unit) {
    val ctx = LocalContext.current
    val local = remember { Local(ctx) }
    val scope = rememberCoroutineScope()
    var tab by remember { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf<String?>(null) }
    val refresh: () -> Unit = {
        if (!busy) { busy = true; scope.launch { note = withContext(Dispatchers.IO) { Radar.check(ctx, alert = false) }; busy = false; reload() } }
    }
    // First open, or the list is more than an hour old: fetch now instead of waiting for the background job.
    LaunchedEffect(Unit) { if (local.feed() == null || System.currentTimeMillis() - local.feedCheckedAt > 3_600_000) refresh() }

    Column(Modifier.fillMaxSize().background(Slw.bg).systemBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(16.dp, 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Spot", color = Slw.spot, fontWeight = FontWeight.Black, fontSize = 22.sp)
            Text("Loot", color = Slw.loot, fontWeight = FontWeight.Black, fontSize = 22.sp)
            Text("Win", color = Slw.win, fontWeight = FontWeight.Black, fontSize = 22.sp)
            Spacer(Modifier.weight(1f))
            TextButton(onClick = refresh, enabled = !busy) { Text(if (busy) "Checking…" else "Refresh", color = Slw.spot) }
        }
        note?.let { Text(it, color = Slw.loot, fontSize = 13.sp, modifier = Modifier.padding(16.dp, 4.dp)) }
        Box(Modifier.weight(1f)) {
            key(tick) {
                when (tab) {
                    0 -> FreeNow(local, reload) { tab = 2 }
                    1 -> Looted(local, reload)
                    else -> Settings(local, reload)
                }
            }
        }
        NavigationBar(containerColor = Slw.card) {
            val c = NavigationBarItemDefaults.colors(selectedTextColor = Slw.text, unselectedTextColor = Slw.dim, indicatorColor = Slw.line, selectedIconColor = Slw.loot, unselectedIconColor = Slw.dim)
            listOf("Free now" to "◎", "Looted" to "▣", "Settings" to "⚙").forEachIndexed { i, (t, icon) ->
                NavigationBarItem(selected = tab == i, onClick = { tab = i }, icon = { Text(icon, fontSize = 18.sp) }, label = { Text(t) }, colors = c)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FreeNow(local: Local, reload: () -> Unit, setUp: () -> Unit) {
    val ctx = LocalContext.current
    val feed = local.feed()
    if (feed == null) { Empty("Getting the free-games list…"); return }
    val now = Instant.now()
    val account = local.account()
    val claimed = account.claimedIds()
    val list = phoneOffers(feed, now, local.prefs())
    val todo = lootQueue(list, claimed)
    val detailed = local.detailed
    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (!local.storesPicked) item {
            val stores = feed.offers.filter { it.isLive(now) }.map { it.store }.distinct().sorted()
            val off = account.storesOff()
            Card {
                Text("Which stores do you use?", color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Text("Tap the ones you don't use to hide them. You can change this in Settings.", color = Slw.dim, fontSize = 13.sp)
                Spacer(Modifier.height(8.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (s in stores) FilterChip(
                        selected = s !in off, onClick = { setStore(local, ctx, s, s !in off); reload() }, label = { Text(s) },
                        colors = FilterChipDefaults.filterChipColors(selectedContainerColor = Slw.spot.copy(alpha = 0.2f), selectedLabelColor = Slw.text, labelColor = Slw.dim),
                    )
                }
                Spacer(Modifier.height(8.dp))
                Button(onClick = { local.storesPicked = true; reload() }, colors = ButtonDefaults.buttonColors(containerColor = Slw.spot, contentColor = Color.Black)) { Text("Done") }
            }
        }
        val needs = account.openNeeds().entries.toList()
        if (needs.isNotEmpty()) item {
            Card {
                Text(if (needs.size == 1) "1 game needs you" else "${needs.size} games need you", color = Slw.spot, fontWeight = FontWeight.Black, fontSize = 18.sp)
                Text("The PC stopped at a check only a person can answer. One tap opens it here, already signed in.", color = Slw.dim, fontSize = 13.sp)
                for ((id, n) in needs.take(5)) Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(n.t, color = Slw.text, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(n.s + (if (n.why.isNotBlank()) " · " + n.why else ""), color = Slw.dim, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    val o = feed.offers.firstOrNull { it.id == id }
                    Button(onClick = { ctx.startActivity(if (o != null) StoreActivity.intent(ctx, o) else StoreActivity.forId(ctx, id, n.t, n.s)) },
                        colors = ButtonDefaults.buttonColors(containerColor = Slw.spot, contentColor = Color.Black)) { Text("Finish it", fontWeight = FontWeight.Bold) }
                }
            }
        }
        item {
            Card {
                if (todo.isEmpty()) {
                    Text("All looted.", color = Slw.win, fontWeight = FontWeight.Black, fontSize = 22.sp)
                    Text("Nothing waiting. You'll get a notification when the next free game appears.", color = Slw.dim, fontSize = 13.sp)
                } else {
                    Text("${todo.size} free ${if (todo.size == 1) "game" else "games"} for you", color = Slw.text, fontWeight = FontWeight.Black, fontSize = 22.sp)
                    val worth = worthText(todo)
                    Text((if (worth.isNotEmpty()) "Worth $worth. " else "") + "PC games land in your store account, ready on the PC.", color = Slw.dim, fontSize = 13.sp)
                    Spacer(Modifier.height(10.dp))
                    Button(
                        onClick = { ctx.startActivity(StoreActivity.run(ctx, todo)) }, modifier = Modifier.fillMaxWidth().height(52.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Slw.loot, contentColor = Color.Black), shape = RoundedCornerShape(12.dp),
                    ) { Text(if (todo.size == 1) "Loot it" else "Loot them all", fontWeight = FontWeight.Black, fontSize = 17.sp) }
                    Text("Opens each store page in turn, all Epic games in one checkout. You press the store's button; SpotLootWin sees when the store took it.", color = Slw.dim, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
                }
            }
        }
        item { AutopilotHint(local, setUp) }
        items(list, key = { it.id }) { o -> GameCard(o, account.claimed[o.id]?.takeIf { !it.gone }, now, detailed) { ctx.startActivity(StoreActivity.intent(ctx, o)) } }
        item {
            val at = feed.updatedAt?.toEpochMilli()
            Text(
                "List updated " + (at?.let { DateUtils.getRelativeTimeSpanString(it).toString() } ?: "recently") + ". Checked on its own about every 30 minutes, even with the app closed.",
                color = Slw.dim, fontSize = 12.sp, modifier = Modifier.padding(top = 4.dp, bottom = 8.dp),
            )
        }
    }
}

/** Art first: the game's picture with the title on it; the facts below. A looted game is dimmed with a stamp. */
@Composable
private fun GameCard(o: Offer, got: io.github.spotlootwin.core.Claim?, now: Instant, detailed: Boolean, onLoot: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    Column(Modifier.fillMaxWidth().clip(shape).background(Slw.card).border(1.dp, Slw.line, shape).clickable(enabled = got == null, onClick = onLoot)) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Slw.line)) {
            if (o.img != null) AsyncImage(model = o.img, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize().alpha(if (got != null) 0.45f else 1f))
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.45f to Color.Transparent, 1f to Color(0xE6000000))))
            Text(
                leftText(o, now).uppercase(), color = if (o.msLeft(now) < 24 * 3_600_000L) Slw.loot else Slw.text, fontSize = 11.sp, fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(10.dp).clip(RoundedCornerShape(6.dp)).background(Color(0x99000000)).padding(horizontal = 8.dp, vertical = 3.dp),
            )
            if (got != null) Text(
                if (got.confirmed) "✓ IN YOUR ${o.store.uppercase()}" else "LOOTED", color = if (got.confirmed) Slw.win else Slw.spot, fontWeight = FontWeight.Black, fontSize = 14.sp,
                modifier = Modifier.align(Alignment.TopEnd).padding(10.dp).border(2.dp, if (got.confirmed) Slw.win else Slw.spot, RoundedCornerShape(6.dp)).padding(horizontal = 8.dp, vertical = 2.dp),
            )
            Text(o.title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.align(Alignment.BottomStart).padding(12.dp))
        }
        Row(Modifier.fillMaxWidth().padding(12.dp, 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                val worth = worthText(listOf(o))
                Text(listOfNotNull(o.store, o.platform.takeIf { detailed }, worth.takeIf { it.isNotEmpty() }?.let { "worth $it" }).joinToString(" · "), color = Slw.dim, fontSize = 13.sp)
                if (detailed && o.genres.isNotEmpty()) Text(o.genres.take(3).joinToString(" · "), color = Slw.dim, fontSize = 12.sp)
                o.desc?.takeIf { detailed && it.isNotBlank() }?.let { Text(it, color = Slw.dim, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 4.dp)) }
            }
            if (got == null) Button(onClick = onLoot, colors = ButtonDefaults.buttonColors(containerColor = Slw.loot, contentColor = Color.Black)) { Text("Loot it", fontWeight = FontWeight.Bold) }
        }
    }
}

private fun setStore(local: Local, ctx: android.content.Context, store: String, off: Boolean) {
    local.update { it.withStore(store, off, System.currentTimeMillis()) }
    if (local.syncOn) CheckWorker.syncSoon(ctx)
}

@Composable
private fun Looted(local: Local, reload: () -> Unit) {
    val ctx = LocalContext.current
    val list = local.account().claimed.filterValues { !it.gone }.entries.sortedByDescending { it.value.at }
    if (list.isEmpty()) { Empty("Nothing looted yet. Games you loot on this phone or on the PC show up here."); return }
    val detailed = local.detailed
    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item { Text("${list.size} looted", color = Slw.text, fontWeight = FontWeight.Black, fontSize = 20.sp) }
        items(list, key = { it.key }) { (id, c) ->
            Card {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(c.t, color = Slw.text, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                        Text(
                            c.s + (if (detailed) " · ${DateUtils.getRelativeTimeSpanString(c.at)}" else "") + " · " + if (c.confirmed) "confirmed by the store" else "marked by you",
                            color = if (c.confirmed) Slw.win else Slw.dim, fontSize = 13.sp,
                        )
                    }
                    if (!c.confirmed) TextButton(onClick = {
                        local.update { it.withoutClaim(id, System.currentTimeMillis(), local.deviceId) }
                        if (local.syncOn) CheckWorker.syncSoon(ctx)
                        reload()
                    }) { Text("Not yet", color = Slw.dim) }
                }
            }
        }
    }
}

@Composable
private fun Settings(local: Local, reload: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var problem by remember { mutableStateOf(local.syncProblem) }
    val runSync: (String?) -> Unit = { token ->
        local.syncOn = true
        scope.launch { problem = withContext(Dispatchers.IO) { GoogleSync.sync(ctx, token) }; reload() }
    }
    val consent = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { res ->
        runCatching { Identity.getAuthorizationClient(ctx).getAuthorizationResultFromIntent(res.data) }
            .onSuccess { runSync(it.accessToken) }
            .onFailure { problem = "Google sign-in was cancelled" }
    }
    val signIn: () -> Unit = {
        Identity.getAuthorizationClient(ctx).authorize(GoogleSync.request)
            .addOnSuccessListener { r ->
                val pi = r.pendingIntent
                if (r.hasResolution() && pi != null) consent.launch(IntentSenderRequest.Builder(pi.intentSender).build()) else runSync(r.accessToken)
            }
            .addOnFailureListener { problem = "Google sign-in is not available in this build yet" }
    }
    val account = local.account()
    val detailed = local.detailed
    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item { AutopilotCard(local, reload) }
        item {
            Card {
                Text("How much to show", color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Spacer(Modifier.height(6.dp))
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                    listOf("Simple", "Detailed").forEachIndexed { i, t ->
                        SegmentedButton(selected = detailed == (i == 1), onClick = { local.detailed = i == 1; reload() }, shape = SegmentedButtonDefaults.itemShape(i, 2)) { Text(t) }
                    }
                }
                Text(if (detailed) "Every fact on each card, and every setting." else "Big pictures, one button, only what you need.", color = Slw.dim, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
            }
        }
        item {
            Card {
                Text("One account for PC and phone", color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                if (!GoogleSync.READY && !local.syncOn) {
                    Text("Not available yet: SpotLootWin's Google sign-in is not set up. Looting on this phone does not need it. The phone and the PC each keep their own list for now.", color = Slw.dim, fontSize = 13.sp)
                    return@Card
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    "Sign in with the same Google account here and in the PC app. What you loot and the stores you switch off are kept in a hidden SpotLootWin file in your own Google Drive. SpotLootWin sees only that file and has no server of its own. Each app keeps working on its own when the other is off.",
                    color = Slw.dim, fontSize = 13.sp,
                )
                Spacer(Modifier.height(10.dp))
                if (!local.syncOn) Button(onClick = signIn, colors = ButtonDefaults.buttonColors(containerColor = Slw.spot, contentColor = Color.Black)) { Text("Sign in with Google") }
                else {
                    Text(
                        if (local.syncedAt > 0) "In step · last synced ${DateUtils.getRelativeTimeSpanString(local.syncedAt)}" else "Signed in · first sync pending",
                        color = Slw.win, fontSize = 13.sp,
                    )
                    val others = account.devices.filterKeys { it != local.deviceId }.values
                    if (others.isNotEmpty()) Text("Also on: " + others.joinToString { "${it.name} (${it.kind})" }, color = Slw.dim, fontSize = 13.sp)
                    Row {
                        OutlinedButton(onClick = { runSync(null) }) { Text("Sync now") }
                        TextButton(onClick = { local.syncOn = false; reload() }) { Text("Stop syncing", color = Slw.dim) }
                    }
                }
                problem?.let { if (local.syncOn || it.contains("not available") || it.contains("cancelled")) Text(it, color = Slw.loot, fontSize = 13.sp) }
            }
        }
        item {
            Card {
                Text("Alerts", color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Toggle("New free games and last chances", local.alertsOn) { local.alertsOn = it; reload() }
                if (detailed) {
                    Toggle("PC games (loot them from the phone)", local.includePc) { local.includePc = it; reload() }
                    Toggle("In-game loot and extras", local.includeLoot) { local.includeLoot = it; reload() }
                }
            }
        }
        item {
            val stores = local.feed()?.offers?.map { it.store }?.toSortedSet().orEmpty()
            val off = account.storesOff()
            Card {
                Text("Stores", color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Text("Switch off stores you don't use. Shared with the PC app.", color = Slw.dim, fontSize = 13.sp)
                for (s in stores) Toggle(s, s !in off) { on -> setStore(local, ctx, s, !on); reload() }
            }
        }
        item { Text("SpotLootWin for Android " + (ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: ""), color = Slw.dim, fontSize = 12.sp, modifier = Modifier.padding(4.dp)) }
    }
}

@Composable
private fun Toggle(label: String, value: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = Slw.text, fontSize = 14.sp, modifier = Modifier.weight(1f))
        Switch(checked = value, onCheckedChange = onChange)
    }
}

@Composable
internal fun Card(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().background(Slw.card, RoundedCornerShape(16.dp)).border(1.dp, Slw.line, RoundedCornerShape(16.dp)).padding(14.dp),
    ) { content() }
}

@Composable
private fun Empty(text: String) {
    Box(Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) { Text(text, color = Slw.dim, fontSize = 15.sp) }
}

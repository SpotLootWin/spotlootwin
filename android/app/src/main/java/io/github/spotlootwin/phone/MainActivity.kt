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
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Tab
import androidx.compose.material3.PrimaryTabRow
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.android.gms.auth.api.identity.Identity
import io.github.spotlootwin.core.Offer
import io.github.spotlootwin.core.phoneOffers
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
    // First open: fetch straight away instead of waiting for the background job.
    LaunchedEffect(Unit) { if (local.feed() == null) refresh() }

    Column(Modifier.fillMaxSize().background(Slw.bg).systemBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(16.dp, 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Spot", color = Slw.spot, fontWeight = FontWeight.Black, fontSize = 22.sp)
            Text("Loot", color = Slw.loot, fontWeight = FontWeight.Black, fontSize = 22.sp)
            Text("Win", color = Slw.win, fontWeight = FontWeight.Black, fontSize = 22.sp)
            Spacer(Modifier.weight(1f))
            TextButton(onClick = refresh, enabled = !busy) { Text(if (busy) "Checking…" else "Refresh", color = Slw.spot) }
        }
        PrimaryTabRow(selectedTabIndex = tab, containerColor = Slw.bg, contentColor = Slw.text) {
            listOf("Free now", "Looted", "Account").forEachIndexed { i, t -> Tab(selected = tab == i, onClick = { tab = i }, text = { Text(t) }) }
        }
        note?.let { Text(it, color = Slw.loot, fontSize = 13.sp, modifier = Modifier.padding(16.dp, 8.dp)) }
        key(tick) {
            when (tab) {
                0 -> FreeNow(local)
                1 -> Looted(local, reload)
                else -> Account(local, reload)
            }
        }
    }
}

private fun left(o: Offer, now: Instant): String {
    val ms = o.msLeft(now)
    if (ms == Long.MAX_VALUE) return "no end date"
    val h = ms / 3_600_000
    return if (h >= 48) "${h / 24} days left" else if (h >= 1) "${h} h left" else "${ms / 60_000} min left"
}

@Composable
private fun FreeNow(local: Local) {
    val ctx = LocalContext.current
    val feed = local.feed()
    val now = Instant.now()
    val account = local.account()
    val claimed = account.claimedIds()
    val list = feed?.let { phoneOffers(it, now, local.prefs()) }.orEmpty()
    if (feed == null) { Empty("Getting the free-games list…"); return }
    val todo = list.count { it.id !in claimed }
    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Text(
                if (todo == 0) "All looted. Nothing waiting." else "$todo free ${if (todo == 1) "game" else "games"} waiting for you",
                color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 18.sp,
            )
            Text("PC games looted here land in your store account, ready on the PC.", color = Slw.dim, fontSize = 13.sp)
        }
        items(list, key = { it.id }) { o ->
            val got = account.claimed[o.id]?.takeIf { !it.gone }
            Card {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(o.title, color = Slw.text, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        val worth = o.price?.takeIf { it > 0 }?.let { " · worth ${o.cur ?: "€"}${"%.2f".format(it)}" } ?: ""
                        Text("${o.store} · ${o.platform} · ${left(o, now)}$worth", color = Slw.dim, fontSize = 13.sp)
                        if (got != null) Text(
                            if (got.confirmed) "✓ IN YOUR ${o.store.uppercase()}" else "LOOTED · marked by you",
                            color = if (got.confirmed) Slw.win else Slw.spot, fontSize = 12.sp, fontWeight = FontWeight.Bold,
                        )
                    }
                    if (got == null) Button(
                        onClick = { ctx.startActivity(StoreActivity.intent(ctx, o)) },
                        colors = ButtonDefaults.buttonColors(containerColor = Slw.loot, contentColor = Color.Black),
                    ) { Text("Loot it", fontWeight = FontWeight.Bold) }
                }
            }
        }
        item {
            val at = feed.updatedAt?.toEpochMilli()
            Text(
                "List updated " + (at?.let { DateUtils.getRelativeTimeSpanString(it).toString() } ?: "recently") + ". Checked on its own about every 30 minutes.",
                color = Slw.dim, fontSize = 12.sp, modifier = Modifier.padding(top = 8.dp),
            )
        }
    }
}

@Composable
private fun Looted(local: Local, reload: () -> Unit) {
    val ctx = LocalContext.current
    val list = local.account().claimed.filterValues { !it.gone }.entries.sortedByDescending { it.value.at }
    if (list.isEmpty()) { Empty("Nothing looted yet. Games you loot on this phone or on the PC show up here."); return }
    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        items(list, key = { it.key }) { (id, c) ->
            Card {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(c.t, color = Slw.text, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                        Text(
                            "${c.s} · ${DateUtils.getRelativeTimeSpanString(c.at)} · " + if (c.confirmed) "confirmed by the store" else "marked by you",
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
private fun Account(local: Local, reload: () -> Unit) {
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
    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Card {
                Text("One account for PC and phone", color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Spacer(Modifier.height(4.dp))
                Text(
                    "Sign in with the same Google account on the PC app and here. What you loot and the stores you switch off are kept in a hidden SpotLootWin file in your own Google Drive. SpotLootWin sees only that file, and has no server of its own. Each app keeps working on its own when the other is off.",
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
                Text("What to show", color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Toggle("PC games (loot them from the phone)", local.includePc) { local.includePc = it; reload() }
                Toggle("In-game loot and extras", local.includeLoot) { local.includeLoot = it; reload() }
                Toggle("Alerts for new games and last chances", local.alertsOn) { local.alertsOn = it; reload() }
            }
        }
        item {
            val stores = local.feed()?.offers?.map { it.store }?.toSortedSet().orEmpty()
            val off = account.storesOff()
            Card {
                Text("Stores", color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Text("Switch off stores you don't use. Shared with the PC app.", color = Slw.dim, fontSize = 13.sp)
                for (s in stores) Toggle(s, s !in off) { on ->
                    local.update { it.withStore(s, !on, System.currentTimeMillis()) }
                    if (local.syncOn) CheckWorker.syncSoon(ctx)
                    reload()
                }
            }
        }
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
private fun Card(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().background(Slw.card, RoundedCornerShape(14.dp)).border(1.dp, Slw.line, RoundedCornerShape(14.dp)).padding(14.dp),
    ) { content() }
}

@Composable
private fun Empty(text: String) {
    Box(Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) { Text(text, color = Slw.dim, fontSize = 15.sp) }
}

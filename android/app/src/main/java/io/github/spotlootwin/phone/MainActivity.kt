package io.github.spotlootwin.phone

import android.Manifest
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.google.android.gms.auth.api.identity.Identity
import io.github.spotlootwin.core.Browse
import io.github.spotlootwin.core.Feed
import io.github.spotlootwin.core.Lang
import io.github.spotlootwin.core.Offer
import io.github.spotlootwin.core.agoText
import io.github.spotlootwin.core.iso
import io.github.spotlootwin.core.tr
import io.github.spotlootwin.core.trText
import io.github.spotlootwin.core.SortBy
import io.github.spotlootwin.core.browse
import io.github.spotlootwin.core.comingNext
import io.github.spotlootwin.core.leftText
import io.github.spotlootwin.core.lootQueue
import io.github.spotlootwin.core.lootStats
import io.github.spotlootwin.core.phoneOffers
import io.github.spotlootwin.core.worthText
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    /** Bumped whenever the screen should re-read what is saved (back from a store page, a check finished). */
    private val tick = mutableIntStateOf(0)
    /** The game whose page is open. */
    private val open = mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        open.value = if (savedInstanceState != null) savedInstanceState.getString("open") else intent.getStringExtra("open")
        setContent { SlwTheme { Home(tick.intValue, open.value, { open.value = it }) { tick.intValue++ } } }
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); open.value = intent.getStringExtra("open") }
    override fun onSaveInstanceState(outState: Bundle) { super.onSaveInstanceState(outState); outState.putString("open", open.value) }
    override fun onResume() { super.onResume(); tick.intValue++ }

    companion object {
        /** Opens the app, on one game's page when [id] is given. */
        fun intent(context: Context, id: String?): Intent = Intent(context, MainActivity::class.java).putExtra("open", id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Home(tick: Int, open: String?, setOpen: (String?) -> Unit, reload: () -> Unit) {
    val ctx = LocalContext.current
    val local = remember { Local(ctx) }
    val scope = rememberCoroutineScope()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf<String?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    // Kept out here, so that coming back from a store page does not throw the user to the top of the list.
    val lists = listOf(rememberLazyListState(), rememberLazyListState(), rememberLazyListState())
    val feed = remember(tick) { local.feed() }
    val refresh: () -> Unit = {
        if (!busy) { busy = true; scope.launch { note = withContext(Dispatchers.IO) { Radar.check(ctx, alert = false) }; busy = false; reload() } }
    }
    // First open, or the list is more than an hour old: fetch now instead of waiting for the background job.
    LaunchedEffect(Unit) { if (local.feed() == null || System.currentTimeMillis() - local.feedCheckedAt > 3_600_000) refresh() }

    val game = open?.let { id -> feed?.let { f -> f.offers.firstOrNull { it.id == id } ?: f.upcoming.firstOrNull { it.id == id } } }
    BackHandler(enabled = game == null && tab != 0) { tab = 0 }
    if (game != null) {
        BackHandler { setOpen(null) }
        key(tick, game.id) { GamePage(local, game, { setOpen(null) }, reload) }
        return
    }
    Column(Modifier.fillMaxSize().background(Slw.bg).statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(16.dp, 10.dp), verticalAlignment = Alignment.CenterVertically) {
            // The name is never mirrored.
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) { Row {
                Text("Spot", color = Slw.spot, fontWeight = FontWeight.Black, fontSize = 22.sp)
                Text("Loot", color = Slw.loot, fontWeight = FontWeight.Black, fontSize = 22.sp)
                Text("Win", color = Slw.win, fontWeight = FontWeight.Black, fontSize = 22.sp)
            } }
        }
        note?.let { Text(trText(it), color = Slw.loot, fontSize = 13.sp, modifier = Modifier.padding(16.dp, 4.dp)) }
        Box(Modifier.weight(1f)) {
            key(tick) {
                when (tab) {
                    0 -> PullToRefreshBox(isRefreshing = busy, onRefresh = refresh, modifier = Modifier.fillMaxSize()) {
                        FreeNow(local, feed, lists[0], query, { query = it }, setOpen, reload) { tab = 2 }
                    }
                    1 -> Looted(local, lists[1], reload)
                    else -> Settings(local, feed, lists[2], reload)
                }
            }
        }
        NavigationBar(containerColor = Slw.card) {
            val c = NavigationBarItemDefaults.colors(selectedTextColor = Slw.text, unselectedTextColor = Slw.dim, indicatorColor = Slw.line, selectedIconColor = Slw.loot, unselectedIconColor = Slw.dim)
            listOf(tr("Free now") to R.drawable.ic_gift, tr("Looted") to R.drawable.ic_looted, tr("Settings") to R.drawable.ic_settings).forEachIndexed { i, (t, icon) ->
                NavigationBarItem(selected = tab == i, onClick = { tab = i }, icon = { Icon(painterResource(icon), contentDescription = null) }, label = { Text(t) }, colors = c)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FreeNow(local: Local, feed: Feed?, state: LazyListState, query: String, setQuery: (String) -> Unit, openGame: (String?) -> Unit, reload: () -> Unit, setUp: () -> Unit) {
    val ctx = LocalContext.current
    if (feed == null) { Empty(tr("Getting the free-games list…")); return }
    val now = Instant.now()
    val account = local.account()
    val claimed = account.claimedIds()
    val prefs = local.prefs()
    val list = phoneOffers(feed, now, prefs)
    val next = comingNext(feed, now, prefs)
    var narrow by remember { mutableStateOf(local.browse) }
    val shown = browse(list, narrow.copy(query = query))
    val todo = lootQueue(list, claimed)
    val detailed = local.detailed
    LazyColumn(state = state, contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxSize()) {
        if (!local.storesPicked) item {
            val stores = feed.offers.filter { it.isLive(now) }.map { it.store }.distinct().sorted()
            val off = account.storesOff()
            Card {
                Text(tr("Which stores do you use?"), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Text(tr("Tap the ones you don't use to hide them. You can change this in Settings."), color = Slw.dim, fontSize = 13.sp)
                Spacer(Modifier.height(8.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (s in stores) FilterChip(
                        selected = s !in off, onClick = { setStore(local, ctx, s, s !in off); reload() }, label = { Text(s) },
                        colors = FilterChipDefaults.filterChipColors(selectedContainerColor = Slw.spot.copy(alpha = 0.2f), selectedLabelColor = Slw.text, labelColor = Slw.dim),
                    )
                }
                Spacer(Modifier.height(8.dp))
                Button(onClick = { local.storesPicked = true; reload() }, colors = ButtonDefaults.buttonColors(containerColor = Slw.spot, contentColor = Slw.on)) { Text(tr("Done")) }
            }
        }
        val needs = account.openNeeds().entries.toList()
        if (needs.isNotEmpty()) item {
            Card {
                Text(if (needs.size == 1) tr("1 game needs you") else tr("{0} games need you", needs.size), color = Slw.spot, fontWeight = FontWeight.Black, fontSize = 18.sp)
                Text(tr("The PC stopped at a check only a person can answer. One tap opens it here, already signed in."), color = Slw.dim, fontSize = 13.sp)
                for ((id, n) in needs.take(5)) Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(iso(n.t), color = Slw.text, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(n.s + (if (n.why.isNotBlank()) " · " + trText(n.why) else ""), color = Slw.dim, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    val o = feed.offers.firstOrNull { it.id == id }
                    Button(onClick = { ctx.startActivity(if (o != null) StoreActivity.intent(ctx, o) else StoreActivity.forId(ctx, id, n.t, n.s)) },
                        colors = ButtonDefaults.buttonColors(containerColor = Slw.spot, contentColor = Slw.on)) { Text(tr("Finish it"), fontWeight = FontWeight.Bold) }
                }
            }
        }
        item {
            Card {
                if (todo.isEmpty()) {
                    Text(tr("All looted."), color = Slw.win, fontWeight = FontWeight.Black, fontSize = 22.sp)
                    Text(tr("Nothing waiting. You'll get a notification when the next free game appears."), color = Slw.dim, fontSize = 13.sp)
                } else {
                    Text(if (todo.size == 1) tr("1 free game for you") else tr("{0} free games for you", todo.size), color = Slw.text, fontWeight = FontWeight.Black, fontSize = 22.sp)
                    val worth = worthText(todo)
                    Text((if (worth.isNotEmpty()) tr("Worth {0}. ", worth) else "") + tr("PC games land in your store account, ready on the PC."), color = Slw.dim, fontSize = 13.sp)
                    Spacer(Modifier.height(10.dp))
                    Button(
                        onClick = { ctx.startActivity(StoreActivity.run(ctx, todo)) }, modifier = Modifier.fillMaxWidth().height(52.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Slw.loot, contentColor = Slw.on), shape = RoundedCornerShape(12.dp),
                    ) { Text(if (todo.size == 1) tr("Loot it") else tr("Loot them all"), fontWeight = FontWeight.Black, fontSize = 17.sp) }
                    Text(tr("Opens each store page in turn, all Epic games in one checkout. You press the store's button; SpotLootWin sees when the store took it."), color = Slw.dim, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
                }
            }
        }
        item { AutopilotHint(local, setUp) }
        if (local.alertsOn && !local.alertAsked && !Notify.allowed(ctx)) item { AlertHint(local, reload) }
        if (next.isNotEmpty()) item {
            Column {
                Text(tr("Coming next"), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp, modifier = Modifier.padding(4.dp, 2.dp, 4.dp, 8.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) { items(next, key = { it.id }) { o -> NextCard(o) { openGame(o.id) } } }
            }
        }
        item(key = "find") {
            FindBar(query, setQuery, narrow, list.map { it.store }.distinct().sorted(), list.flatMap { it.genres }.groupingBy { it }.eachCount().toList().sortedByDescending { it.second }.map { it.first }.take(14)) { narrow = it; local.browse = it }
        }
        if (shown.isEmpty() && list.isNotEmpty()) item {
            Card {
                Text(tr("No free game matches"), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                TextButton(onClick = { setQuery(""); narrow = Browse(sort = narrow.sort); local.browse = narrow }) { Text(tr("Show all {0}", list.size), color = Slw.spot) }
            }
        }
        items(shown, key = { it.id }) { o -> GameCard(o, account.claimed[o.id]?.takeIf { !it.gone }, now, detailed, { openGame(o.id) }) { ctx.startActivity(StoreActivity.intent(ctx, o)) } }
        item {
            val at = feed.updatedAt?.toEpochMilli()
            Text(
                (if (at != null) tr("List updated {0}. ", agoText(at)) else "") + tr("Checked on its own about every 30 minutes, even with the app closed."),
                color = Slw.dim, fontSize = 12.sp, modifier = Modifier.padding(top = 4.dp, bottom = 8.dp),
            )
        }
    }
}

/** Art first: the game's picture with the title on it; the facts below. A looted game is dimmed with a stamp. */
@Composable
private fun GameCard(o: Offer, got: io.github.spotlootwin.core.Claim?, now: Instant, detailed: Boolean, onOpen: () -> Unit, onLoot: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    Column(Modifier.fillMaxWidth().clip(shape).background(Slw.card).border(1.dp, Slw.line, shape).clickable(onClick = onOpen)) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Slw.line)) {
            if (o.img != null) AsyncImage(model = o.img, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize().alpha(if (got != null) 0.45f else 1f))
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.45f to Color.Transparent, 1f to Color(0xE6000000))))
            Text(
                leftText(o, now).uppercase(), color = if (o.msLeft(now) < 24 * 3_600_000L) Slw.lootOnPicture else Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(10.dp).clip(RoundedCornerShape(6.dp)).background(Color(0x99000000)).padding(horizontal = 8.dp, vertical = 3.dp),
            )
            if (got != null) Text(
                if (got.confirmed) tr("✓ IN YOUR {0}", o.store.uppercase()) else tr("LOOTED"), color = if (got.confirmed) Slw.winOnPicture else Slw.spotOnPicture, fontWeight = FontWeight.Black, fontSize = 14.sp,
                modifier = Modifier.align(Alignment.TopEnd).padding(10.dp).border(2.dp, if (got.confirmed) Slw.winOnPicture else Slw.spotOnPicture, RoundedCornerShape(6.dp)).padding(horizontal = 8.dp, vertical = 2.dp),
            )
            Text(iso(o.title), color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.align(Alignment.BottomStart).padding(12.dp))
        }
        Row(Modifier.fillMaxWidth().padding(12.dp, 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                val worth = worthText(listOf(o))
                Text(listOfNotNull(o.store, o.platform.takeIf { detailed }, worth.takeIf { it.isNotEmpty() }?.let { tr("worth {0}", it) }).joinToString(" · "), color = Slw.dim, fontSize = 13.sp)
                if (detailed && o.genres.isNotEmpty()) Text(o.genres.take(3).joinToString(" · ") { trText(it) }, color = Slw.dim, fontSize = 12.sp)
                o.desc?.takeIf { detailed && it.isNotBlank() }?.let { Text(iso(it), color = Slw.dim, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 4.dp)) }
            }
            if (got == null) Button(onClick = onLoot, colors = ButtonDefaults.buttonColors(containerColor = Slw.loot, contentColor = Slw.on)) { Text(tr("Loot it"), fontWeight = FontWeight.Bold) }
        }
    }
}

/** A game that is announced and not free yet. */
@Composable
private fun NextCard(o: Offer, onOpen: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Column(Modifier.width(220.dp).clip(shape).background(Slw.card).border(1.dp, Slw.line, shape).clickable(onClick = onOpen)) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Slw.line)) {
            if (o.img != null) AsyncImage(model = o.img, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
        Column(Modifier.padding(10.dp, 8.dp)) {
            Text(iso(o.title), color = Slw.text, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(tr("{0} · from {1}", o.store, whenText(o.from!!)), color = Slw.dim, fontSize = 12.sp, maxLines = 2)
        }
    }
}

/** Search, sort, and one filter each for the store and the genre. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FindBar(query: String, setQuery: (String) -> Unit, b: Browse, stores: List<String>, genres: List<String>, set: (Browse) -> Unit) {
    Column {
        OutlinedTextField(
            value = query, onValueChange = setQuery, singleLine = true, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp),
            placeholder = { Text(tr("Search free games")) }, leadingIcon = { Icon(painterResource(R.drawable.ic_search), null, tint = Slw.dim) },
            trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { setQuery("") }) { Icon(painterResource(R.drawable.ic_close), tr("Clear search"), tint = Slw.dim) } },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        )
        FlowRow(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Pick(tr(b.sort.label), false, SortBy.entries.map { tr(it.label) }) { i -> set(b.copy(sort = SortBy.entries[i])) }
            Pick(b.store ?: tr("All stores"), b.store != null, listOf(tr("All stores")) + stores) { i -> set(b.copy(store = stores.getOrNull(i - 1))) }
            if (genres.isNotEmpty()) Pick(b.genre?.let { trText(it) } ?: tr("All genres"), b.genre != null, listOf(tr("All genres")) + genres.map { trText(it) }) { i -> set(b.copy(genre = genres.getOrNull(i - 1))) }
        }
    }
}

@Composable
private fun Pick(label: String, on: Boolean, options: List<String>, pick: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        FilterChip(selected = on, onClick = { open = true }, label = { Text("$label ▾") },
            colors = FilterChipDefaults.filterChipColors(selectedContainerColor = Slw.spot.copy(alpha = 0.2f), selectedLabelColor = Slw.text, labelColor = Slw.text))
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEachIndexed { i, t -> DropdownMenuItem(text = { Text(t, color = Slw.text) }, onClick = { open = false; pick(i) }) }
        }
    }
}

/** Says what the alerts are for before Android asks whether they may be shown. */
@Composable
private fun AlertHint(local: Local, reload: () -> Unit) {
    val ctx = LocalContext.current
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { local.alertAsked = true; reload() }
    Card {
        Text(tr("Hear about free games in time"), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
        Text(tr("One notification when a game becomes free, one before it ends, and one when Autopilot looted something or needs you. No ads."), color = Slw.dim, fontSize = 13.sp)
        Row(Modifier.padding(top = 8.dp)) {
            Button(onClick = { if (Build.VERSION.SDK_INT >= 33) ask.launch(Manifest.permission.POST_NOTIFICATIONS) else { local.alertAsked = true; notificationSettings(ctx); reload() } },
                colors = ButtonDefaults.buttonColors(containerColor = Slw.spot, contentColor = Slw.on)) { Text(tr("Allow alerts"), fontWeight = FontWeight.Bold) }
            TextButton(onClick = { local.alertAsked = true; reload() }) { Text(tr("Not now"), color = Slw.dim) }
        }
    }
}

private fun notificationSettings(ctx: Context) {
    runCatching { ctx.startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, ctx.packageName)) }
}

private fun setStore(local: Local, ctx: Context, store: String, off: Boolean) {
    local.update { it.withStore(store, off, System.currentTimeMillis()) }
    if (local.syncOn) CheckWorker.syncSoon(ctx)
}

@Composable
private fun Looted(local: Local, state: LazyListState, reload: () -> Unit) {
    val ctx = LocalContext.current
    val list = local.account().claimed.filterValues { !it.gone }.entries.sortedByDescending { it.value.at }
    if (list.isEmpty()) { Empty(tr("Nothing looted yet. Games you loot on this phone or on the PC show up here.")); return }
    val detailed = local.detailed
    val month = LocalDate.now().withDayOfMonth(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
    val stats = lootStats(list.map { it.value }, month)
    LazyColumn(state = state, contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxSize()) {
        item {
            Card {
                Text(stats.worth.ifEmpty { tr("{0} looted", stats.games) }, color = Slw.win, fontWeight = FontWeight.Black, fontSize = 28.sp)
                Text(
                    (if (stats.worth.isEmpty()) "" else if (stats.games == 1) tr("what your looted game normally costs") + " · " else tr("what your {0} looted games normally cost", stats.games) + " · ") + tr("{0} this month", stats.thisMonth),
                    color = Slw.dim, fontSize = 13.sp,
                )
                Text(stats.stores.take(4).joinToString(" · ") { "${it.first} ${it.second}" }, color = Slw.text, fontSize = 13.sp, modifier = Modifier.padding(top = 6.dp))
                TextButton(onClick = { shareText(ctx, (if (stats.worth.isEmpty()) tr("I looted {0} free games with SpotLootWin", stats.games) else tr("I looted {0} free games worth {1} with SpotLootWin", stats.games, stats.worth)) + ": https://github.com/SpotLootWin/spotlootwin") }) { Text(tr("Share"), color = Slw.spot) }
            }
        }
        items(list, key = { it.key }) { (id, c) ->
            Card {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(iso(c.t), color = Slw.text, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                        Text(
                            c.s + (if (detailed) " · ${agoText(c.at)}" else "") + " · " + if (c.confirmed) tr("confirmed by the store") else tr("marked by you"),
                            color = if (c.confirmed) Slw.win else Slw.dim, fontSize = 13.sp,
                        )
                    }
                    if (!c.confirmed) TextButton(onClick = {
                        local.update { it.withoutClaim(id, System.currentTimeMillis(), local.deviceId) }
                        if (local.syncOn) CheckWorker.syncSoon(ctx)
                        FreeWidget.refresh(ctx)
                        reload()
                    }) { Text(tr("Not yet"), color = Slw.dim) }
                }
            }
        }
    }
}

@Composable
private fun Settings(local: Local, feed: Feed?, state: LazyListState, reload: () -> Unit) {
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
            .onFailure { problem = tr("Google sign-in was cancelled") }
    }
    val signIn: () -> Unit = {
        Identity.getAuthorizationClient(ctx).authorize(GoogleSync.request)
            .addOnSuccessListener { r ->
                val pi = r.pendingIntent
                if (r.hasResolution() && pi != null) consent.launch(IntentSenderRequest.Builder(pi.intentSender).build()) else runSync(r.accessToken)
            }
            .addOnFailureListener { problem = tr("Google sign-in is not available in this build yet") }
    }
    val account = local.account()
    val detailed = local.detailed
    LazyColumn(state = state, contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxSize()) {
        item { AutopilotCard(local, reload) }
        item {
            Card {
                Text(tr("How much to show"), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Spacer(Modifier.height(6.dp))
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                    listOf(tr("Simple"), tr("Detailed")).forEachIndexed { i, t ->
                        SegmentedButton(selected = detailed == (i == 1), onClick = { local.detailed = i == 1; reload() }, shape = SegmentedButtonDefaults.itemShape(i, 2)) { Text(t) }
                    }
                }
                Text(if (detailed) tr("Every fact on each card, and every setting.") else tr("Big pictures, one button, only what you need."), color = Slw.dim, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
                Spacer(Modifier.height(12.dp))
                Text(if (Lang.he) "שפה · Language" else "Language · שפה", color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Spacer(Modifier.height(6.dp))
                val screen = LocalActivity.current
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                    listOf("system" to tr("Phone's"), "he" to "עברית", "en" to "English").forEachIndexed { i, (k, t) ->
                        SegmentedButton(selected = local.language == k, onClick = {
                            local.language = k; Notify.channels(ctx); FreeWidget.refresh(ctx); screen?.recreate()
                        }, shape = SegmentedButtonDefaults.itemShape(i, 3)) { Text(t) }
                    }
                }
                Spacer(Modifier.height(12.dp))
                Text(tr("Colours"), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Spacer(Modifier.height(6.dp))
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                    listOf("system" to tr("Phone's"), "dark" to tr("Dark"), "light" to tr("Light")).forEachIndexed { i, (k, t) ->
                        SegmentedButton(selected = local.theme == k, onClick = { local.theme = k; Slw.choice = k; reload() }, shape = SegmentedButtonDefaults.itemShape(i, 3)) { Text(t) }
                    }
                }
                val widgets = AppWidgetManager.getInstance(ctx)
                if (widgets?.isRequestPinAppWidgetSupported == true) TextButton(onClick = { widgets.requestPinAppWidget(ComponentName(ctx, FreeWidget::class.java), null, null) }) { Text(tr("Put the widget on my home screen"), color = Slw.spot) }
            }
        }
        item {
            Card {
                Text(tr("One account for PC and phone"), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                if (!GoogleSync.READY && !local.syncOn) {
                    Text(tr("Not available yet: SpotLootWin's Google sign-in is not set up. Looting on this phone does not need it. The phone and the PC each keep their own list for now."), color = Slw.dim, fontSize = 13.sp)
                    return@Card
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    tr("Sign in with the same Google account here and in the PC app. What you loot and the stores you switch off are kept in a hidden SpotLootWin file in your own Google Drive. SpotLootWin sees only that file and has no server of its own. Each app keeps working on its own when the other is off."),
                    color = Slw.dim, fontSize = 13.sp,
                )
                Spacer(Modifier.height(10.dp))
                if (!local.syncOn) Button(onClick = signIn, colors = ButtonDefaults.buttonColors(containerColor = Slw.spot, contentColor = Slw.on)) { Text(tr("Sign in with Google")) }
                else {
                    Text(
                        if (local.syncedAt > 0) tr("In step · last synced {0}", agoText(local.syncedAt)) else tr("Signed in · first sync pending"),
                        color = Slw.win, fontSize = 13.sp,
                    )
                    val others = account.devices.filterKeys { it != local.deviceId }.values
                    if (others.isNotEmpty()) Text(tr("Also on: ") + others.joinToString { "${it.name} (${it.kind})" }, color = Slw.dim, fontSize = 13.sp)
                    Row {
                        OutlinedButton(onClick = { runSync(null) }) { Text(tr("Sync now")) }
                        TextButton(onClick = { local.syncOn = false; reload() }) { Text(tr("Stop syncing"), color = Slw.dim) }
                    }
                }
                problem?.let { if (local.syncOn || it != local.syncProblem) Text(trText(it), color = Slw.loot, fontSize = 13.sp) }
            }
        }
        item {
            Card {
                Text(tr("Alerts"), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Toggle(tr("New free games and last chances"), local.alertsOn) { local.alertsOn = it; reload() }
                Toggle(tr("Quiet at night (23:00 to 8:00)"), local.quietNights) { local.quietNights = it; reload() }
                if (!Notify.allowed(ctx)) Text(tr("Android is blocking this app's notifications."), color = Slw.loot, fontSize = 13.sp)
                TextButton(onClick = { notificationSettings(ctx) }) { Text(tr("Sounds and more in Android's settings"), color = Slw.spot) }
            }
        }
        item {
            Card {
                Text(tr("What to show"), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Toggle(tr("Games that need a subscription (Prime, PS Plus)"), local.includeNeeds) { local.includeNeeds = it; FreeWidget.refresh(ctx); reload() }
                val hidden = local.hidden.size
                if (hidden > 0) TextButton(onClick = { local.hidden = emptySet(); FreeWidget.refresh(ctx); reload() }) { Text(tr("Show the {0} I'm not interested in again", hidden), color = Slw.spot) }
                if (detailed) {
                    Toggle(tr("PC games (loot them from the phone)"), local.includePc) { local.includePc = it; reload() }
                    Toggle(tr("In-game loot and extras"), local.includeLoot) { local.includeLoot = it; reload() }
                }
            }
        }
        item {
            val stores = feed?.offers?.map { it.store }?.toSortedSet().orEmpty()
            val off = account.storesOff()
            Card {
                Text(tr("Stores"), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Text(tr("Switch off stores you don't use. Shared with the PC app."), color = Slw.dim, fontSize = 13.sp)
                for (s in stores) Toggle(s, s !in off) { on -> setStore(local, ctx, s, !on); reload() }
            }
        }
        item {
            Card {
                Text(tr("Help"), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Text(tr("No ads and no tracking. SpotLootWin has no server: your list and store sign-ins stay on this phone."), color = Slw.dim, fontSize = 13.sp)
                TextButton(onClick = { report(ctx, null) }) { Text(tr("Report a problem"), color = Slw.spot) }
                TextButton(onClick = { open(ctx, "https://github.com/SpotLootWin/spotlootwin") }) { Text(tr("About SpotLootWin and its source code"), color = Slw.spot) }
            }
        }
        item { Text(tr("SpotLootWin for Android ") + (ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: ""), color = Slw.dim, fontSize = 12.sp, modifier = Modifier.padding(4.dp)) }
    }
}

@Composable
private fun Toggle(label: String, value: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().toggleable(value, role = Role.Switch, onValueChange = onChange).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = Slw.text, fontSize = 14.sp, modifier = Modifier.weight(1f).padding(end = 8.dp))
        Switch(checked = value, onCheckedChange = null)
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

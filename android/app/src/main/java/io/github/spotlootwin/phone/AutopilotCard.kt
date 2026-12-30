package io.github.spotlootwin.phone

import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import android.widget.Toast
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.spotlootwin.core.AUTO_STORES
import io.github.spotlootwin.core.Item
import io.github.spotlootwin.core.StoreSteps
import io.github.spotlootwin.core.agoText
import io.github.spotlootwin.core.iso
import io.github.spotlootwin.core.tr
import io.github.spotlootwin.core.trText

fun itemText(x: Item): String = when (x.r) {
    "looted" -> tr("Looted")
    "already" -> tr("Already yours")
    "signed-out" -> tr("Sign in to {0}", x.s)
    "ended" -> trText(x.note).ifEmpty { tr("The offer is over") }
    "failed" -> trText(x.note).ifEmpty { tr("Did not work") } + ". " + tr("Tries again later")
    else -> trText(x.note).ifEmpty { tr("Needs you") }
}

/** Autopilot's switches: one per store, on only after reading that store's rule. */
@Composable
internal fun AutopilotCard(local: Local, reload: () -> Unit) {
    val ctx = LocalContext.current
    val auto = local.auto()
    var asking by remember { mutableStateOf<String?>(null) }
    Card {
        Text(tr("Autopilot"), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
        Text(tr("Loots new free games by itself on this phone, with the app closed and the PC off. It checks about every 30 minutes; a phone that lies still for hours can take longer."), color = Slw.dim, fontSize = 13.sp)
        for (s in AUTO_STORES) Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            val on = s in auto.on
            Column(Modifier.weight(1f)) {
                Text(s, color = Slw.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                if (on) when {
                    s in local.paused -> Text(tr("Paused by SpotLootWin for now"), color = Slw.loot, fontSize = 12.sp)
                    auto.signedIn[s] == true -> Text(tr("Signed in"), color = Slw.win, fontSize = 12.sp)
                    else -> Text(tr("Not signed in on this phone"), color = Slw.loot, fontSize = 12.sp)
                }
            }
            if (on && auto.signedIn[s] != true) TextButton(onClick = { ctx.startActivity(SignInActivity.intent(ctx, s)) }) { Text(tr("Sign in"), color = Slw.spot, fontWeight = FontWeight.Bold) }
            Switch(checked = on, onCheckedChange = { if (it) asking = s else { local.updateAuto { a -> a.withStore(s, false, System.currentTimeMillis()) }; reload() } })
        }
        Text(tr("Steam stays one tap: its terms forbid automation, so SpotLootWin never claims there for you."), color = Slw.dim, fontSize = 12.sp)
        if (auto.on.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Button(onClick = { CheckWorker.lootSoon(ctx); Toast.makeText(ctx, tr("Looting. You'll get a notification"), Toast.LENGTH_SHORT).show() },
                colors = ButtonDefaults.buttonColors(containerColor = Slw.loot, contentColor = Slw.on)) { Text(tr("Loot now"), fontWeight = FontWeight.Bold) }
            auto.runs.firstOrNull()?.let { r ->
                Text(tr("Last run · {0}", agoText(r.at)), color = Slw.text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 8.dp))
                for (x in r.items.take(8)) Text("${iso(x.t)}: ${itemText(x)}", color = if (x.r == "looted" || x.r == "already") Slw.win else Slw.dim, fontSize = 13.sp)
            }
            if (!ctx.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(ctx.packageName)) {
                Text(tr("To make it more punctual, set this app's battery use to Unrestricted."), color = Slw.dim, fontSize = 12.sp, modifier = Modifier.padding(top = 8.dp))
                TextButton(onClick = { runCatching { ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName))) } }) { Text(tr("Open app settings"), color = Slw.spot) }
            }
        }
    }
    asking?.let { s ->
        AlertDialog(
            onDismissRequest = { asking = null },
            title = { Text(tr("Loot on {0} by itself?", s)) },
            text = { Text(trText(StoreSteps.rule(s)) + "\n\n" + tr("It orders only when the total is 0, and never answers a captcha.")) },
            confirmButton = { Button(onClick = {
                asking = null
                local.updateAuto { a -> a.withStore(s, true, System.currentTimeMillis()) }
                if (local.auto().signedIn[s] != true) ctx.startActivity(SignInActivity.intent(ctx, s)) else CheckWorker.lootSoon(ctx)
                reload()
            }, colors = ButtonDefaults.buttonColors(containerColor = Slw.loot, contentColor = Slw.on)) { Text(tr("Turn on")) } },
            dismissButton = { TextButton(onClick = { asking = null }) { Text(tr("Cancel")) } },
        )
    }
}

/** On the first screen: what autopilot is, until it is on; then only what it needs. */
@Composable
internal fun AutopilotHint(local: Local, setUp: () -> Unit) {
    val ctx = LocalContext.current
    val auto = local.auto()
    if (auto.on.isEmpty()) Card {
        Text(tr("Loot without lifting a finger"), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
        Text(tr("Autopilot can take new free games on Epic, GOG and itch.io by itself, with this app closed and the PC off."), color = Slw.dim, fontSize = 13.sp)
        Spacer(Modifier.height(8.dp))
        Button(onClick = setUp, colors = ButtonDefaults.buttonColors(containerColor = Slw.spot, contentColor = Slw.on)) { Text(tr("Set up autopilot"), fontWeight = FontWeight.Bold) }
    } else auto.on.firstOrNull { auto.signedIn[it] != true }?.let { s ->
        Card {
            Text(tr("Autopilot needs your {0} sign-in", s), color = Slw.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
            Text(tr("Once, on this phone."), color = Slw.dim, fontSize = 13.sp)
            Spacer(Modifier.height(8.dp))
            Button(onClick = { ctx.startActivity(SignInActivity.intent(ctx, s)) }, colors = ButtonDefaults.buttonColors(containerColor = Slw.spot, contentColor = Slw.on)) { Text(tr("Sign in"), fontWeight = FontWeight.Bold) }
        }
    }
}

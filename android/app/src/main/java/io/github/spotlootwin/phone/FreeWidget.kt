package io.github.spotlootwin.phone

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.view.View
import android.widget.RemoteViews
import io.github.spotlootwin.core.Lang
import io.github.spotlootwin.core.iso
import io.github.spotlootwin.core.leftText
import io.github.spotlootwin.core.lootQueue
import io.github.spotlootwin.core.phoneOffers
import io.github.spotlootwin.core.tr
import java.time.Instant

/** Home screen widget: the free games not looted yet, ending first on top. Redrawn after every check and every loot. */
class FreeWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) { for (id in ids) manager.updateAppWidget(id, draw(context)) }

    companion object {
        private val ROWS = listOf(Triple(R.id.row1, R.id.title1, R.id.sub1), Triple(R.id.row2, R.id.title2, R.id.sub2), Triple(R.id.row3, R.id.title3, R.id.sub3), Triple(R.id.row4, R.id.title4, R.id.sub4))

        fun refresh(context: Context) {
            val m = AppWidgetManager.getInstance(context) ?: return
            val me = ComponentName(context, FreeWidget::class.java)
            if (m.getAppWidgetIds(me).isNotEmpty()) m.updateAppWidget(me, draw(context))
        }

        internal fun draw(context: Context): RemoteViews {
            val local = Local(context); val now = Instant.now()
            val list = local.feed()?.let { lootQueue(phoneOffers(it, now, local.prefs()), local.account().claimedIds()) }
            val v = RemoteViews(context.packageName, R.layout.widget)
            v.setInt(R.id.root, "setLayoutDirection", if (Lang.he) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR)
            v.setTextViewText(R.id.head, when { list == null -> tr("Open SpotLootWin once"); list.isEmpty() -> tr("All looted"); list.size == 1 -> tr("1 free game"); else -> tr("{0} free games", list.size) })
            v.setOnClickPendingIntent(R.id.root, PendingIntent.getActivity(context, 0, MainActivity.intent(context, null), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            for ((i, row) in ROWS.withIndex()) {
                val o = list?.getOrNull(i)
                v.setViewVisibility(row.first, if (o == null) View.GONE else View.VISIBLE)
                if (o == null) continue
                v.setTextViewText(row.second, iso(o.title)); v.setTextViewText(row.third, "${o.store} · ${leftText(o, now)}")
                v.setOnClickPendingIntent(row.first, PendingIntent.getActivity(context, 100 + i, MainActivity.intent(context, o.id), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            }
            return v
        }
    }
}

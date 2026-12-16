package cn.studev.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import androidx.glance.GlanceId
import androidx.glance.action.ActionParameters
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.ActionCallback
import cn.studev.world.Task

/** A delayed second tap cannot reopen a completed task or act on a removed item. */
internal fun taskToComplete(tasks: List<Task>, id: String) = tasks.firstOrNull {
    it.id == id && it.parent == null && it.done == null && it.deleted != true
}

/** A task ticked off on the home screen is done in the app too, and every widget redraws. */
class ToggleTask : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val id = parameters[TASK] ?: return
        cn.studev.account.Accounts.get(context).current()
        val store = cn.studev.me.TaskStore(context)
        taskToComplete(store.all.value, id)?.let(store::toggleDone)
        CampusWidget.refreshAll(context)
    }
}

open class CampusWidgetReceiver(override val glanceAppWidget: GlanceAppWidget) : GlanceAppWidgetReceiver() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        super.onUpdate(context, appWidgetManager, appWidgetIds)
        WidgetRefreshWorker.refresh(context)
    }
    override fun onEnabled(context: Context) { super.onEnabled(context); WidgetRefreshWorker.enable(context) }
    override fun onDisabled(context: Context) { super.onDisabled(context); WidgetRefreshWorker.disable(context) }
}
class LineWidgetReceiver : CampusWidgetReceiver(LineWidget())
class DayWidgetReceiver : CampusWidgetReceiver(DayWidget())
class WeekWidgetReceiver : CampusWidgetReceiver(WeekWidget())
class ListWidgetReceiver : CampusWidgetReceiver(ListWidget())

package cn.studev.me

import android.content.SharedPreferences
import cn.studev.app.Navigation

/** The first group stays visible. The second starts on the bar, the third in the profile. */
data class PrimaryTabs(val order: List<String> = defaults, val hidden: Set<String> = optional) {
    val visible get() = Navigation.primary.first() + order.filterNot(hidden::contains).map { it to labels.getValue(it) }

    companion object {
        val labels = Navigation.primary.drop(1).flatten().toMap()
        private val defaults = labels.keys.toList()
        private val optional = Navigation.primary.last().map { it.first }.toSet()

        fun load(device: SharedPreferences): PrimaryTabs {
            val saved = device.getString("navigation", null)?.split(',').orEmpty()
            val order = (saved.filter(labels::containsKey) + defaults).distinct()
            val hidden = device.getStringSet("hidden-tabs", optional).orEmpty().intersect(labels.keys)
            return PrimaryTabs(order, hidden)
        }
    }
}

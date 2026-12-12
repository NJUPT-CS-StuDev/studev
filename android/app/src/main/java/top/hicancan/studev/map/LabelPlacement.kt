package top.hicancan.studev.map

internal class LabelInfo(
    val id: String, val text: String, val at: DoubleArray, val height: Double,
    val minZoom: Double, val priority: Int, val teach: Boolean, val place: Boolean,
)

/**
 * Model labels precede entity labels. A modelled building also appears in entities.json;
 * its second, ground-level entry would overwrite the roof under the same projection key.
 * Resolve identity before ranking so entity-only places still have their own anchor.
 */
internal fun List<LabelInfo>.inPlacementOrder() = distinctBy { it.id }.sortedBy { it.priority }

/**
 * One camera frame, in surface pixels. Call in map priority order. A teaching card reserves
 * its full badge space even before the day's data arrives; only its text can depend on it.
 */
internal class LabelPlacement(
    private val width: Int, private val height: Int, private val density: Float,
    private val counts: Map<String, Pair<Int, Int>>?,
) {
    data class Card(val x: Int, val y: Int, val count: Int?)

    private val taken = mutableListOf<FloatArray>()

    fun place(id: String, text: String, teach: Boolean, x: Float, y: Float): Card? {
        if (x < -40 || x > width + 40 || y < 0 || y > height) return null
        val w = (text.length * (if (teach) 13 else 11) + if (teach) 40 else 8) * density
        val h = (if (teach) 26 else 16) * density
        val box = floatArrayOf(x - w / 2, y - h / 2 - 6, x + w / 2, y + h / 2 + 2)
        if (taken.any { box[0] < it[2] && it[0] < box[2] && box[1] < it[3] && it[1] < box[3] }) return null
        taken += box
        return Card(x.toInt(), y.toInt(), if (teach && counts != null) counts[id]?.first ?: 0 else null)
    }
}

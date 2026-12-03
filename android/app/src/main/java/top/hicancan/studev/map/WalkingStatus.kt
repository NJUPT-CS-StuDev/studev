package top.hicancan.studev.map

import kotlinx.serialization.Serializable

@Serializable internal data class WalkingFloor(val building: String, val level: Int)

@Serializable internal data class WalkingSupport(
    val kind: String, val building: String? = null, val level: Int? = null,
) {
    fun floor(): WalkingFloor? =
        if (kind == "floor" && !building.isNullOrBlank() && level != null) WalkingFloor(building, level) else null
}

@Serializable internal data class WalkingProgress(val phase: String, val via: String? = null)

@Serializable internal data class WalkingStatus(
    val firstPersonWeight: Double,
    val eyeOverSupportM: Double,
    val support: WalkingSupport? = null,
    val progress: WalkingProgress,
) {
    val near get() = firstPersonWeight >= 0.5
    fun floor(): WalkingFloor? = if (near) support?.floor() else null
}

/** One control press means one physical hop, not a direct floor selection. */
internal fun WalkingFloor.directionTo(building: String?, selected: Int): Int? =
    if (building == this.building) selected.compareTo(level) else null

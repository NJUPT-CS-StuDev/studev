package top.hicancan.studev.map

import android.graphics.Paint
import android.graphics.RectF
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import top.hicancan.studev.R
import top.hicancan.studev.app.Tokens
import kotlin.math.hypot
import kotlin.math.roundToInt

@Serializable
internal data class GroundLabel(val text: String, val kind: String, val at: List<Double>,
    val tier: Int, val bearing: Double? = null) {
    val key get() = "ground/$kind/$text/${at.getOrNull(0)}/${at.getOrNull(1)}"
    val minZoom get() = maxOf(when (kind) {
        "water" -> 13.5
        "way","green" -> 14.0
        "surface" -> 15.0
        else -> 15.5
    }, when (tier) { 1 -> 13.5; 2 -> 14.0; else -> 15.5 })
}

internal fun groundLabels(manifest: String): List<GroundLabel> =
    mapJson.parseToJsonElement(manifest).jsonObject["labels"]?.jsonArray.orEmpty()
        .mapNotNull { runCatching { mapJson.decodeFromJsonElement<GroundLabel>(it) }.getOrNull() }
        .filter { it.text.isNotBlank() && it.at.size == 3 && it.at.all(Double::isFinite) }
        .sortedBy { it.tier }

private fun mix(a: Color, b: Color, t: Float) =
    Color(a.red+(b.red-a.red)*t,a.green+(b.green-a.green)*t,a.blue+(b.blue-a.blue)*t)

@Composable
internal fun BaseMapMarks(map: CampusMapController, labels: List<GroundLabel>, night: Float) {
    val screen = map.projected
    val pose = map.pose
    val brand = if (night > .55f) Tokens.Color.Dark.brand else Tokens.Color.Light.brand
    val route = if (night > .55f) Tokens.Color.Dark.route else Tokens.Color.Light.route
    val textColor = mix(Tokens.Scene.Day.label, Tokens.Scene.Night.label, night)
    val haloColor = mix(Tokens.Scene.Day.halo, Tokens.Scene.Night.halo, night)
    val fix = map.location
    val at = screen["location"]
    val localDensity = LocalDensity.current.density
    Box(Modifier.fillMaxSize()) {
        Canvas(Modifier.fillMaxSize()) {
            val occupied = mutableListOf<RectF>()
            val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                typeface = android.graphics.Typeface.create("sans-serif",android.graphics.Typeface.NORMAL)
                textAlign = Paint.Align.CENTER; strokeJoin = Paint.Join.ROUND
            }
            drawIntoCanvas { canvas ->
                val native = canvas.nativeCanvas
                for (label in labels) {
                    if (pose.zoom < label.minZoom) continue
                    val place = screen[label.key] ?: continue
                    if (place.x !in -30f..(size.width+30f) || place.y !in 0f..size.height) continue
                    text.textSize = (if (label.kind == "way")
                        10f + ((pose.zoom-14)/4).coerceIn(0.0,1.0).toFloat()*2.5f else 11f) * density
                    val w = text.measureText(label.text) / 2 + 4 * density
                    val h = text.textSize * .5f + 4 * density
                    val rect = RectF(place.x-w,place.y-h,place.x+w,place.y+h)
                    if (occupied.any { RectF.intersects(it,rect) }) continue
                    occupied += rect
                    native.save()
                    label.bearing?.let { b ->
                        var turn = ((b-pose.bearing+450) % 360) - 180
                        if (turn < -90) turn += 180
                        if (turn > 90) turn -= 180
                        native.rotate(turn.toFloat(),place.x,place.y)
                    }
                    val baseline = place.y - (text.ascent()+text.descent())*.5f
                    text.style = Paint.Style.STROKE; text.color = haloColor.toArgb(); text.strokeWidth = 2.6f*density
                    native.drawText(label.text,place.x,baseline,text)
                    text.style = Paint.Style.FILL; text.color = textColor.toArgb()
                    native.drawText(label.text,place.x,baseline,text)
                    native.restore()
                }
            }
            for ((i,item) in map.routeEndpoints.withIndex()) {
                val p=screen["endpoint/$i"] ?: continue
                val dot=Offset(p.x,p.y)
                drawCircle(Color.White, 8*density,dot)
                drawCircle(route,8*density,dot,style=Stroke(3*density))
                drawIntoCanvas { canvas ->
                    val paint=Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        textSize=13*density; textAlign=Paint.Align.CENTER
                        typeface=android.graphics.Typeface.create("sans-serif-medium",android.graphics.Typeface.NORMAL)
                        style=Paint.Style.STROKE; color=android.graphics.Color.WHITE; strokeWidth=4*density
                    }
                    val y=p.y-19*density
                    canvas.nativeCanvas.drawText(item.second,p.x,y,paint)
                    paint.style=Paint.Style.FILL; paint.color=android.graphics.Color.rgb(32,33,36)
                    canvas.nativeCanvas.drawText(item.second,p.x,y,paint)
                }
            }
            if (at != null && fix != null) {
                val center=Offset(at.x,at.y)
                val edge=screen["location-radius"]
                val radius=edge?.let { hypot(it.x-at.x,it.y-at.y) } ?: 0f
                if (radius > 0) drawCircle(brand.copy(alpha=.15f),radius.coerceAtMost(size.width*2),center)
                if (fix.heading == null) {
                    drawCircle(Color.White,9*density,center)
                    drawCircle(brand,7*density,center)
                }
            }
        }
        if (at != null && fix?.heading != null) Image(painterResource(R.drawable.ic_location_course), contentDescription = null,
            modifier = Modifier.offset { IntOffset((at.x-18*localDensity).roundToInt(),(at.y-18*localDensity).roundToInt()) }
                .size(36.dp).graphicsLayer { rotationZ = (fix.heading - pose.bearing).toFloat() })
    }
}

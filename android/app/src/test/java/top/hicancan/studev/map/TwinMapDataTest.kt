package top.hicancan.studev.map

import androidx.compose.ui.geometry.Rect
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue

import kotlinx.serialization.json.*
import org.junit.Assert.assertEquals
import org.junit.Test

class TwinMapDataTest {
    @Test fun routeFitUsesSurfaceOriginAndNotTheFullWindow() {
        val surface = Rect(0f,30f,600f,879f)
        val fit = routeViewportInsets(surface,326f,465f,1.5f)
        assertNotNull(fit)
        val inset = fit!!
        assertEquals((326.0 - 30.0) / 1.5 + 24.0,inset.top,.01)
        assertEquals((879.0 - 465.0) / 1.5 + 24.0,inset.bottom,.01)
        assertTrue(inset.top + inset.bottom < 849 / 1.5)
        assertTrue((326 + 960 - 465 + 72) > 849)
    }

    @Test fun overlappingCardsAndTinyGapsCannotCreateInvalidRouteFits() {
        val surface = Rect(0f,20f,600f,500f)
        assertNull(routeViewportInsets(surface,300f,295f,1.5f))
        assertNull(routeViewportInsets(surface,300f,305f,1.5f))
        assertNull(routeViewportInsets(surface,20f,500f,Float.NaN))
        assertNull(routeViewportInsets(Rect(0f,20f,7f,500f),20f,500f,1.5f))
        val tight = routeViewportInsets(surface,260f,290f,1.5f)!!
        assertEquals(8.0,480.0 / 1.5 - tight.top - tight.bottom,.001)
        val outside = routeViewportInsets(surface,0f,700f,1.5f)!!
        assertEquals(24.0,outside.top,0.0)
        assertEquals(24.0,outside.bottom,0.0)
    }

    @Test fun enoughMarginIsReleasedForTheMeasuredThreeRouteFootprintAtMinimumZoom() {
        val measured = Box2(118.925991,32.11103,118.9275927,32.1135196)
        val footprint = routeExtentAtMinimum(measured)
        val surface = Rect(0f,0f,600f,849f)
        val old = routeViewportInsets(surface,326f,466f,1.5f)!!
        val adapted = routeViewportInsets(surface,326f,466f,1.5f,footprint)!!
        val height = 849 / 1.5
        assertTrue(height - old.top - old.bottom < footprint.height)
        assertTrue(height - adapted.top - adapted.bottom > footprint.height + 5)
        assertEquals(36.0,adapted.left,0.0)
        assertEquals(old,routeViewportInsets(surface,326f,466f,1.5f,RouteFitExtent(1.0,1.0)))
        val center = routeFallbackCenter(measured,adapted,13.5)
        assertEquals((measured.west + measured.east) / 2,center[0],1e-9)
        assertTrue(center[1] < (measured.north + measured.south) / 2)
    }

    @Test fun openingCameraIncludesEveryValueRequiredByTheRenderer() {
        val config = mapJson.parseToJsonElement(encodeCamera(MapPose(listOf(118.925,32.110)))).jsonObject
        assertEquals(15.75,config.getValue("zoom").jsonPrimitive.double,0.0)
        assertEquals(-24.0,config.getValue("bearing").jsonPrimitive.double,0.0)
        assertEquals(52.0,config.getValue("pitch").jsonPrimitive.double,0.0)
        assertEquals(listOf(118.925,32.110),config.getValue("center").jsonArray.map { it.jsonPrimitive.double })
    }

    @Test fun groundLabelsStayOptionalAndUseOnlyWholeTriples() {
        assertEquals(emptyList<GroundLabel>(),groundLabels("""{"format":"njupt-twin/2"}"""))
        val labels=groundLabels("""{"labels":[
            {"text":"路","kind":"way","at":[118.9,32.1,2.0],"tier":2,"bearing":40},
            {"text":"湖","kind":"water","at":[118.9,32.1,1.0],"tier":1},
            {"text":"夹断","kind":"green","at":[118.9,32.1],"tier":1}]}""")
        assertEquals(listOf("water","way"),labels.map { it.kind })
        assertEquals(13.5,labels[0].minZoom,0.0)
        assertEquals(40.0,labels[1].bearing!!,0.0)
    }
}

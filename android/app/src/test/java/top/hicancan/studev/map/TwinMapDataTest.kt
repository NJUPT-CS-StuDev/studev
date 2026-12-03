package top.hicancan.studev.map

import kotlinx.serialization.json.*
import org.junit.Assert.assertEquals
import org.junit.Test

class TwinMapDataTest {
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

package top.hicancan.studev.data

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class CampusV5FilesTest {
    @get:Rule val tmp = TemporaryFolder()

    @Test fun activeRecordAndResourcesAreOutsideTheLegacyStore() {
        val files = tmp.root
        val old = files.resolve("campus/release.json")
        old.parentFile!!.mkdirs()
        old.writeText("legacy release")
        val archived = files.resolve("campus/r-old__app/space/仙林/network.json")
        archived.parentFile!!.mkdirs()
        archived.writeText("wayfind-graph/1")
        val v5 = CampusV5Files(files)
        v5.activate("new release")
        v5.activate("next release")
        val resource = v5.resource("https://maps.example/space/v5-author","仙林/network.json")
        resource.parentFile!!.mkdirs()
        resource.writeText("wayfind-graph/2")
        assertEquals(files.resolve("campus-v5/release.json"),v5.active)
        assertEquals(files.resolve("campus-v5/app.json"),v5.runtime)
        assertEquals("next release",v5.active.readText())
        assertEquals("legacy release",old.readText())
        assertEquals("wayfind-graph/1",archived.readText())
        assertEquals("wayfind-graph/2",resource.readText())
        assertFalse(v5.active.parentFile!!.listFiles()!!.any { it.name.endsWith(".pending") })
    }
}

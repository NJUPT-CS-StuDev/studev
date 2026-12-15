package cn.studev.world

import cn.studev.data.Lab
import java.text.Normalizer
import java.util.Locale
import kotlinx.serialization.Serializable

/** Lab sheets left out, lab courses not taken and single sittings missed. */
@Serializable
data class LabChoices(val off: List<String> = emptyList(), val drop: List<String> = emptyList(), val skip: List<String> = emptyList(), val classes: List<String> = emptyList())

object Labs {
    /**
     * A person's lab sources: their own class plus
     * explicitly selected extra classes. Lecture attendance never changes these sources.
     */
    fun combine(classLabs: List<Lab>, extraClasses: List<String>, allLabs: List<Lab>): List<Lab> {
        val brought = allLabs.filter { lab -> lab.classes.any { it in extraClasses } }
        return (classLabs + brought).distinctBy { it.id }.sortedWith(compareBy({ it.date }, { it.start }, { it.id }))
    }
    /** A lab sheet's name across its versions: the file name without the date it was sent. */
    fun sheet(lab: Lab) = Exams.sheetName(lab.source)
    fun courseKey(lab: Lab) = sheet(lab) + ":" + Normalizer.normalize(lab.course.name, Normalizer.Form.NFKC).trim().lowercase(Locale.ROOT).replace(Regex("\\s+"), " ")
    /**
     * What a person chose about labs: a lab sheet comes from outside the
     * teaching office, so each is theirs to take or leave whole; then a lab course or a single sitting.
     */
    fun attending(labs: List<Lab>, choices: LabChoices) =
        labs.filter { sheet(it) !in choices.off && courseKey(it) !in choices.drop && it.id !in choices.skip }
}

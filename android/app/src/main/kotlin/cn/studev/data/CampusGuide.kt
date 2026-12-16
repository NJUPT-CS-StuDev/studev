package cn.studev.data

import kotlinx.serialization.Serializable

private val unsupported = Regex("""[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]""")
internal fun editorialText(s: String) = s.isNotBlank() && !unsupported.containsMatchIn(s)

@Serializable data class SchoolLink(val label: String, val url: String) {
    init {
        require(editorialText(label) && editorialText(url) &&
            Regex("""https?://(?:[a-z0-9-]+\.)*njupt\.edu\.cn/[^\s\\]*""").matches(url))
    }
}

/** An edition replaces the whole guide. An empty notices map retires all term announcements. */
@Serializable data class CampusGuide(
    val registrar: SchoolLink, val bulletin: SchoolLink, val notices: Map<String, List<String>>,
    val title: String, val check: String, val personal: String, val official: String,
    val assistant: String, val missing: String, val review: String, val related: String,
    val exams: List<String>, val courses: List<String>, val short_courses: Map<String, String>,
) {
    init {
        require(listOf(title, check, personal, official, assistant, missing, review, related).all(::editorialText))
        require((notices.values + listOf(exams, courses)).all { it.isNotEmpty() && it.all(::editorialText) })
        require(short_courses.all { (name, label) -> editorialText(name) && editorialText(label) })
        require(notices.keys.all { term -> Regex("""[0-9]{4}-[0-9]{4}-[12]""").matches(term) &&
            term.take(4).toInt() + 1 == term.substring(5, 9).toInt() })
    }
}

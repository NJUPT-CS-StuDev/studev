package cn.studev.app

import cn.studev.device.DeviceRefreshWorker
import cn.studev.widget.WidgetRefreshWorker
import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.glance.appwidget.updateAll
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import cn.studev.data.*
import cn.studev.me.CampusSettings
import cn.studev.me.PersonalSettings
import cn.studev.me.TimetableEdits
import cn.studev.device.*
import cn.studev.timetable.*
import cn.studev.widget.CampusWidget
import cn.studev.world.*
import cn.studev.timetable.personal.*
import cn.studev.account.Accounts
import cn.studev.device.PhoneFacts
import java.time.LocalDate

data class AcademicState(val repository: AcademicRepository? = null, val term: TeachingTerm? = null, val periods: List<TeachingPeriod> = emptyList(),
    val classes: List<TeachingClass> = emptyList(),
    val selected: Selection = Selection(), val catalog: List<CatalogCourse> = emptyList(),
    val catalogBusy: Boolean = false, val catalogError: String? = null,
    /** The person's labs: their class's, as their own timetable takes them. */
    val labs: List<Lab> = emptyList(),
    val rooms: RoomIndex? = null, val busy: Boolean = true, val loadedClass: String? = null,
    val error: String? = null, val downloading: Boolean = false,
    val calendar: List<CalendarTerm> = emptyList(), val notice: MorningRun? = null,
    val missing: Set<ScheduleSource> = emptySet()) {
    fun rule(settings: PersonalSettings) = term?.let { runRule(it, calendar, notice, settings.runs[it.term]?.window) }
    val readingLocal get() = term == null && busy && !downloading
    fun readyFor(prefs: PersonalSettings) = term != null && !busy && error == null &&
        prefs.owner != null && selected.local.owner == prefs.owner && loadedClass == prefs.klass
    val holidays by lazy { CampusLine.holidays(calendar) }
}
/** What a check for updates says, shown over whatever is open: while it looks, then what it found. */
sealed interface UpdateNews {
    data object Checking : UpdateNews
    data class Found(val title: String, val detail: String) : UpdateNews
}
class CampusModel(application: Application) : AndroidViewModel(application) {
    val presence = Accounts.get(application).presence
    val settings = CampusSettings(application)
    internal val conversations by lazy { cn.studev.ai.Conversations(application, this, viewModelScope) }
    /** One's own tasks, on this device. */
    val tasks = cn.studev.me.TaskStore(application)
    val sync = cn.studev.me.Sync(application, tasks, settings, Accounts.get(application), viewModelScope) { reloadPersonal() }
    /** Coming back to the app also looks for newer campus data (at most every ten minutes): the site serves only its
     * current release, so a release kept open for hours would otherwise ask for files no longer there. */
    fun resume() {
        sync.resume()
        val now = System.currentTimeMillis()
        if (now - checked < 10 * 60_000 || loading?.isActive == true) return
        checked = now
        viewModelScope.launch { releases.check() }
        viewModelScope.launch {
            try { AcademicRepository.discover(getApplication(), settings.state.value.klass)?.let { take(it) } }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { /* Offline or unreadable: the data at hand stays in use. */ }
        }
    }
    fun pause() = sync.pause()
    private var checked = System.currentTimeMillis()
    private val _state = MutableStateFlow(AcademicState())
    val state = _state.asStateFlow()
    private val _update = MutableStateFlow<UpdateNews?>(null)
    val update = _update.asStateFlow()
    fun closeUpdate() { _update.value = null }
    private val releases = AppUpdates(application.filesDir.resolve("app-release.json"))
    internal val requiredUpdate = releases.required
    private val _notice = MutableStateFlow<String?>(null)
    val notice = _notice.asStateFlow()
    private var loading: Job? = null
    @Volatile private var viewing = CampusDay.now().toLocalDate()

    fun showDate(date: LocalDate) {
        viewing = date
        val before = state.value
        val repo = before.repository ?: return
        val target = before.calendar.semesterOn(date) ?: return
        if (before.term?.term == target.schedule?.teaching && !before.busy) return
        loading?.cancel()
        editing?.cancel()
        _state.value = before.copy(busy = true, error = null)
        loading = viewModelScope.launch {
            try {
                val base = try { readCampus(repo) }
                catch (e: java.io.IOException) { readCampus(repo, local = false) }
                loadSchedule(base)
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) {
                _state.update { it.copy(busy = false, error = "暂时打不开这个学期的课表，请重试。") }
            }
        }
    }
    private var phone: Job? = null
    private var editing: Job? = null
    init {
        // The first lesson needs this library. Load it alongside the timetable, off the UI thread.
        viewModelScope.launch(Dispatchers.Default) { core }
        viewModelScope.launch { releases.check() }
        viewModelScope.launch {
            AcademicRepository.retired.collect { retired ->
                if (state.value.repository?.release?.version == retired.version) {
                    try { AcademicRepository.discover(getApplication(), settings.state.value.klass)?.let { take(it) } }
                    catch (e: CancellationException) { throw e }
                    catch (_: Exception) { /* A failed check leaves the saved snapshot and retry available. */ }
                }
            }
        }
        viewModelScope.launch {
            presence.map { it.owner }.distinctUntilChanged().collect { owner ->
                if (settings.state.value.owner == owner && tasks.owner == owner) return@collect
                phone?.cancel()
                val switching = settings.state.value.owner != null
                settings.select(owner)
                tasks.select(owner)
                if (switching) {
                    WidgetRefreshWorker.refresh(application)
                    DeviceRefreshWorker.enqueue(application)
                }
                reloadPersonal()
            }
        }
        load()
        viewModelScope.launch(Dispatchers.IO) { DeviceRefreshWorker.schedule(application) }
    }
    fun clearNotice() { _notice.value = null }
    fun tell(message: String) { _notice.value = message }
    fun load() {
        editing?.cancel()
        loading?.cancel()
        loading = viewModelScope.launch {
            try {
                _state.update { it.copy(busy = it.term == null || !it.readyFor(settings.state.value), error = null) }
                try {
                    loadSchedule(withContext(Dispatchers.Default) {
                        readCampus(AcademicRepository.open(getApplication(), onDownload = {
                            _state.update { if (it.term == null && it.busy && !it.downloading) it.copy(downloading = true) else it }
                        }))
                    })
                } catch (e: CancellationException) { throw e }
                catch (_: DataUnavailableException) { loadSchedule(readCampus(AcademicRepository.bundled(getApplication()))) }
                // The packaged release stays immediately usable while the website is checked.
                AcademicRepository.discover(getApplication(), settings.state.value.klass)?.let { found -> take(found) }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) {
                if (state.value.busy) _state.update { it.copy(busy = false, error = "暂时打不开校园数据，请再试一次") }
                else tell("校园数据暂时无法更新，仍显示上次的安排。")
            }
        }
    }
    private suspend fun readCampus(source: AcademicRepository, local: Boolean = true) = withContext(Dispatchers.Default) {
        val reads = ScheduleReads()
        val calendar = reads.read(ScheduleSource.Calendar) { (if (local) source.stored else source).calendar() }.orEmpty()
        val entry = calendar.semesterOn(viewing)
        val repo = source.forSemester(entry)
        val facts = if (local) repo.stored else repo
        val classes = async { reads.read(ScheduleSource.Classes) { facts.classes() }.orEmpty() }
        val rooms = async { reads.read(ScheduleSource.Rooms) { facts.rooms() } }
        val runs = async { reads.read(ScheduleSource.Runs) { facts.runs() }.orEmpty() }
        val semester = facts.term()
        require(semester.term == repo.release.teaching && (entry == null || semester.weeks.first().start == entry.start))
        AcademicState(repo, semester, facts.periods(), classes.await(), rooms = rooms.await(),
            calendar = calendar, notice = runs.await()[semester.term], missing = reads.missing)
    }
    fun chooseClass(id: String) {
        settings.update { it.copy(klass = id) }
        reloadPersonal()
    }

    // A release, the chosen schedule and its labs form one visible timetable. Never
    // publish a new term with an empty selection while its rows are still being read.
    private suspend fun loadSchedule(base: AcademicState, local: Boolean = true) {
        val repo = requireNotNull(base.repository)
        val term = requireNotNull(base.term)
        val accounts = Accounts.get(getApplication())
        while (true) {
            val previous = state.value.repository
            if (previous?.release?.newerThan(repo.release) == true) return
            val owner = accounts.current()?.id.orEmpty()
            settings.select(owner)
            tasks.select(owner)
            val prefs = settings.state.value
            val source = if (local) repo.stored else repo
            val (selected, catalog, labs, missing) = source.enrollment(prefs, term, base.catalog)
            if (accounts.current()?.id.orEmpty() != owner || settings.state.value != prefs) continue
            currentCoroutineContext().ensureActive()
            val current = state.value
            if (current.repository !== previous) {
                if (current.repository != null && repo.release.newerThan(current.repository.release)) continue
                return
            }
            if (base.calendar.semesterOn(viewing)?.schedule?.teaching?.let { it != term.term } == true) {
                loadSchedule(readCampus(repo, local), local)
                return
            }
            check(selected.local.owner == owner)
            // A newly selected class may not be cached yet on a newer snapshot. Do not
            // announce an empty ready timetable before the first read of its course rows.
            if (local && ScheduleSource.Courses in missing && selected.local.plan.courses == null) {
                val fresh = readCampus(repo, local = false)
                if (state.value.repository === previous) loadSchedule(fresh, local = false)
                return
            }
            val target = if (local && repo === previous && !current.busy) current else base
            val gaps = target.missing.intersect(setOf(ScheduleSource.Classes, ScheduleSource.Rooms,
                ScheduleSource.Calendar, ScheduleSource.Runs)) + missing
            _state.value = target.copy(selected = selected, labs = labs, loadedClass = prefs.klass, missing = gaps,
                catalog = catalog.ifEmpty { target.catalog }, busy = false, downloading = false, error = null)
            if (previous !== repo) {
                previous?.closeSearch()
                allMeetings?.cancel()
                allMeetings = null
            }
            if (previous?.release?.version != repo.release.version || previous === repo) syncPhone()
            sync.select(term.term, selected.local, base.calendar.mapNotNull { it.schedule?.teaching })
            if (local && gaps.isNotEmpty()) {
                val fresh = readCampus(repo, local = false)
                if (state.value.repository === repo && state.value.selected === selected) loadSchedule(fresh, local = false)
            }
            return
        }
    }
    fun openCourseManager() {
        val current = state.value
        if (current.catalog.isNotEmpty() || current.catalogBusy) return
        val repo = current.repository ?: return
        viewModelScope.launch {
            _state.update { it.copy(catalogBusy = true, catalogError = null) }
            try {
                val catalog = repo.catalog()
                _state.update { stateNow ->
                    if (stateNow.repository !== repo) return@update stateNow
                    stateNow.copy(catalog = catalog, catalogBusy = false)
                }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { _state.update { if (it.repository === repo) it.copy(catalogBusy = false, catalogError = "暂时打不开全校课程目录，请再试一次") else it } }
        }
    }
    private fun applyTimetableChange(added: CatalogCourse? = null, change: (TimetableEdits) -> TimetableEdits) {
        val term = state.value.term?.term ?: return
        settings.updateTimetable(term, change)
        editing?.cancel()
        editing = viewModelScope.launch {
          try {
            val current = state.value
            val prefs = settings.state.value
            if (current.term?.term != term || !current.readyFor(prefs)) return@launch
            val catalog = if (added == null) current.catalog else listOf(added) + current.catalog
            val picks = selectedCourses(getApplication(), current.selected.local.owner, term, prefs.timetableEdits(term).added, catalog)
            if (state.value.selected !== current.selected || settings.state.value != prefs) return@launch
            _state.update { it.copy(selected = it.selected.edit(prefs, current.term, picks.groups), missing = picks.gaps(it.missing)) }
            syncPhone()
          } catch (e: CancellationException) { throw e }
          catch (_: Exception) { tell("课程目录尚未下载，修改已保存；请联网打开课表后重试。现有日历和提醒保持不变。") }
        }
    }
    fun setLabs(change: (LabChoices) -> LabChoices) {
        settings.update { it.copy(labs = change(it.labs)) }
        reloadPersonal()
    }
    fun addTeachingClass(rows: List<TeachingMeeting>) {
        val id = rows.first().teaching_class.id
        applyTimetableChange(CatalogCourse(rows)) { it.copy(added = (it.added + id).distinct(), hidden = it.hidden - id) }
    }
    fun restoreCourse(id: String) = applyTimetableChange { it.copy(hidden = it.hidden - id) }
    fun removeCourse(id: String) = applyTimetableChange { edits ->
        when {
            Courses.isCustom(id) -> edits.copy(custom = edits.custom.filter { "custom:${it.id}" != id })
            id in edits.added -> edits.copy(added = edits.added - id)
            else -> edits.copy(hidden = edits.hidden + id)
        }
    }
    /** A name of one's own for a course, or back to its own name when `name` is blank. */
    fun renameCourse(identity: String, name: String) = applyTimetableChange { edits ->
        edits.copy(names = if (name.isBlank()) edits.names - identity else edits.names + (identity to name.trim().take(60)))
    }
    fun saveCustomCourse(course: CustomCourse) = applyTimetableChange { edits -> edits.copy(custom = edits.custom.filter { it.id != course.id } + course) }
    /** Undoes what was changed about the class's timetable; one's own courses stay, since they are deleted one by one. */
    fun resetTimetableEdits() = applyTimetableChange { TimetableEdits(custom = it.custom) }
    fun reloadPersonal() {
        val before = state.value
        if (before.repository == null) return
        loading?.cancel()
        editing?.cancel()
        val owner = presence.value.owner
        // Keep the current page during a refresh, but never show another person's
        // or another class's rows while switching to a different schedule.
        if (before.loadedClass != settings.state.value.klass || before.selected.local.owner != owner)
            _state.value = before.copy(selected = Selection(), labs = emptyList(), busy = true, error = null)
        if (owner == null) return
        loading = viewModelScope.launch {
            try {
                val nextTerm = before.calendar.semesterOn(viewing)?.schedule?.teaching
                loadSchedule(if (nextTerm != null && nextTerm != before.term?.term) readCampus(before.repository) else state.value)
            }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                val message = (e as? DataUnavailableException)?.message ?: "暂时打不开课表，请再试一次"
                if (state.value.busy) _state.update { it.copy(busy = false, error = message) }
                else tell("课表暂时无法更新，仍显示上次的安排。")
            }
        }
    }
    fun savePersonal(plan: Plan, previous: LocalPlan = state.value.selected.local) {
        val term = state.value.term?.term ?: return
        viewModelScope.launch {
            try {
                PlanStore(getApplication(), term).save(previous, plan)
                reloadPersonal()
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { tell("日程未保存，请重新核对本机内容。") }
        }
    }
    fun skippedExams(state: AcademicState) = state.selected.skipped(settings.state.value, state.repository?.examTerm)
    fun examAttendance(id: String, attending: Boolean) = examChoices(mapOf(id to attending))
    /** Takes exams away from one's own line (false) or brings them back (true). */
    fun examChoices(choices: Map<String, Boolean>) {
        val current = state.value
        val repo = current.repository ?: return
        val mine = choices.filterKeys { id -> current.selected.rows.exams.any { it.id == id } }
        if (mine.isNotEmpty()) {
            val selected = current.selected
            try { savePersonal(attend(selected.plan, selected.rows.exams, mine), selected.local) }
            catch (_: IllegalStateException) { tell("日程未保存，请重新核对本机内容。") }
        }
        val shared = current.selected.reference.filter { it.id in choices }
            .associate { ExamAttendance.key(it) to choices.getValue(it.id) }
        if (shared.isEmpty()) return
        val klass = settings.state.value.klass ?: return
        val term = repo.examTerm ?: return
        settings.updateExamAttendance(term, klass, shared)
        syncPhone()
    }
    fun sharedLine(): CampusLine? {
        val current = state.value
        val term = current.term ?: return null
        if (current.busy || current.error != null) return null
        val prefs = settings.state.value
        val shared = current.selected.forAssistant(prefs, term, current.selected.picked)
        return myLine(current.copy(selected = shared), prefs)
    }

    /** The visitor's own timeline, the same line the web draws. */
    fun myLine(state: AcademicState, settings: PersonalSettings, tasks: List<cn.studev.world.Task> = cn.studev.me.TaskStore.live(this.tasks.all.value)): CampusLine? {
        if (!state.readyFor(settings) || settings.owner != presence.value.owner) return null
        val term = state.term ?: return null
        val grade = CampusLine.grade(state.classes.find { it.id == settings.klass }?.grade, term)
        return state.selected.line(settings, term, state.periods, state.labs, state.holidays, state.rule(settings), grade, tasks, state.repository?.guide ?: return null)
    }
    private var allMeetings: Deferred<List<TeachingMeeting>>? = null
    /** Every meeting of the term, for viewing a teacher, a course or a room. */
    suspend fun meetings(): List<TeachingMeeting> {
        val repo = state.value.repository ?: return emptyList()
        val loading = allMeetings ?: viewModelScope.async { repo.meetings() }.also { allMeetings = it }
        return try { loading.await() } catch (e: CancellationException) { throw e } catch (e: Exception) { allMeetings = null; throw e }
    }
    fun setRun(change: (cn.studev.me.RunSettings) -> cn.studev.me.RunSettings) {
        val snapshot = state.value
        val term = snapshot.term?.term ?: return
        updatePhone { prefs -> prefs.editRun(term, requireNotNull(snapshot.rule(prefs)), change) }
    }
    fun updatePhone(change: (PersonalSettings) -> PersonalSettings) { settings.update(change); syncPhone() }
    private suspend fun take(repo: AcademicRepository): Boolean {
        val current = state.value.repository?.release
        if (current != null && !repo.release.newerThan(current)) return false
        loadSchedule(readCampus(repo))
        return state.value.repository?.release?.version == repo.release.version
    }
    /** Asked for: looks for a newer app and newer data, and says what it found in a dialog over whatever is open. */
    fun refresh() {
        if (_update.value == UpdateNews.Checking) return
        _update.value = UpdateNews.Checking
        viewModelScope.launch {
            val versions = { "App ${cn.studev.BuildConfig.VERSION_NAME} · 数据 ${state.value.repository?.release?.version.orEmpty()}" }
            val checkedApp = async { releases.check() }
            val fresh = try {
                AcademicRepository.discover(getApplication(), settings.state.value.klass)?.let { take(it) }
            } catch (e: CancellationException) { throw e } catch (_: Exception) {
                _update.value = UpdateNews.Found("新数据暂时无法读取", "继续使用当前数据，请稍后再试。\n${versions()}")
                return@launch
            }
            val verified = checkedApp.await()
            _update.value = when {
                fresh == null -> UpdateNews.Found("暂时连不上", "仍显示上次的校园数据，请联网后重试。\n${versions()}")
                fresh -> UpdateNews.Found("校园数据已更新", versions())
                !verified -> UpdateNews.Found("暂时连不上", "暂时无法核对应用版本。\n${versions()}")
                else -> UpdateNews.Found("已是最新", versions())
            }
        }
    }
    fun syncPhone() {
        if (state.value.busy || state.value.error != null) return
        phone?.cancel()
        phone = viewModelScope.launch {
            val expectedSettings = settings.state.value
            if (!state.value.readyFor(expectedSettings) || presence.value.owner != expectedSettings.owner) return@launch
            try {
                val snapshot = state.value
                val active = snapshot.calendar.semesterOn(CampusDay.now().toLocalDate())
                if (active != null && active.schedule?.teaching != snapshot.term?.term) {
                    DeviceRefreshWorker.enqueue(getApplication())
                    return@launch
                }
                val events = if (expectedSettings.reminders || expectedSettings.calendar || expectedSettings.calendarExams) {
                    val timeline = myLine(snapshot, expectedSettings) ?: return@launch
                    withContext(Dispatchers.Default) { timeline.lessonsAndExams() }
                } else emptyList()
                if (snapshot.selected !== state.value.selected || settings.state.value != expectedSettings) return@launch
                DeviceSchedule.update(getApplication(), events, expectedSettings,
                    PhoneFacts(snapshot.calendar, snapshot.rule(expectedSettings), requireNotNull(snapshot.term).term, snapshot.selected.plan, snapshot.missing))
                CampusWidget.refreshAll(getApplication())
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { tell("同步未完成，请检查权限后重试") }
        }
    }
}

package top.hicancan.studev.app

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.glance.appwidget.updateAll
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import top.hicancan.studev.data.*
import top.hicancan.studev.me.CampusSettings
import top.hicancan.studev.me.PersonalSettings
import top.hicancan.studev.me.TimetableEdits
import top.hicancan.studev.device.*
import top.hicancan.studev.timetable.*
import top.hicancan.studev.widget.CampusWidget
import top.hicancan.studev.world.*
import top.hicancan.studev.timetable.personal.*
import top.hicancan.studev.account.Accounts
import top.hicancan.studev.device.PhoneFacts

data class AcademicState(val repository: AcademicRepository? = null, val term: TeachingTerm? = null, val periods: List<TeachingPeriod> = emptyList(),
    val classes: List<TeachingClass> = emptyList(),
    val selected: Selection = Selection(), val catalog: List<CatalogCourse> = emptyList(),
    val catalogBusy: Boolean = false, val catalogError: String? = null,
    /** The person's labs: their class's, as their own timetable takes them. */
    val labs: List<Lab> = emptyList(),
    val rooms: RoomIndex? = null, val busy: Boolean = true, val loadedClass: String? = null,
    val error: String? = null, val downloading: Boolean = false,
    val calendar: List<CalendarTerm> = emptyList(), val run: MorningRun? = null,
    /** The newest app the website offers, and whether this one can no longer read its data. */
    val app: AppRelease? = null, val appRequired: Boolean = false) {
    fun readyFor(prefs: PersonalSettings) = term != null && !busy && error == null &&
        prefs.owner != null && selected.local.owner == prefs.owner && loadedClass == prefs.klass
    val appBehind get() = app != null && app.versionCode > top.hicancan.studev.BuildConfig.VERSION_CODE
    val holidays by lazy { CampusLine.holidays(calendar) }
}
/** What a check for updates says, shown over whatever is open: while it looks, then what it found. */
sealed interface UpdateNews {
    data object Checking : UpdateNews
    /** [app] is set when a newer app is out; the dialog then offers its download page. */
    data class Found(val title: String, val detail: String, val app: AppRelease? = null) : UpdateNews
}
class CampusModel(application: Application) : AndroidViewModel(application) {
    val presence = Accounts.get(application).presence
    val settings = CampusSettings(application)
    internal val conversations by lazy { top.hicancan.studev.ai.Conversations(application, this, viewModelScope) }
    /** One's own tasks, on this device. */
    val tasks = top.hicancan.studev.me.TaskStore(application)
    private val sync = top.hicancan.studev.me.Sync(tasks, settings, Accounts.get(application), viewModelScope) { reloadPersonal() }
    /** Coming back to the app also looks for newer campus data (at most every ten minutes): the site serves only its
     * current release, so a release kept open for hours would otherwise ask for files no longer there. */
    fun resume() {
        sync.resume()
        refreshPersonal()
        val now = System.currentTimeMillis()
        if (now - checked < 10 * 60_000 || loading?.isActive == true) return
        checked = now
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
    /** A newer app found by an automatic check is announced once per version; after that the timetable keeps saying so quietly. */
    private val announced = application.getSharedPreferences("updates", android.content.Context.MODE_PRIVATE)
    private val _notice = MutableStateFlow<String?>(null)
    val notice = _notice.asStateFlow()
    private var loading: Job? = null
    private var phone: Job? = null
    private var editing: Job? = null
    init {
        viewModelScope.launch {
            AcademicRepository.retired.collect { retired ->
                if (state.value.repository?.release == retired) {
                    try { AcademicRepository.discover(getApplication(), settings.state.value.klass)?.let { take(it) } }
                    catch (e: CancellationException) { throw e }
                    catch (_: Exception) { /* A failed check leaves the saved snapshot and retry available. */ }
                }
            }
        }
        viewModelScope.launch {
            presence.map { it.owner }.distinctUntilChanged().collect { owner ->
                if (settings.state.value.owner == owner && tasks.owner == owner) return@collect
                transfer?.cancel()
                phone?.cancel()
                val switching = settings.state.value.owner != null
                settings.select(owner)
                tasks.select(owner)
                if (switching) {
                    top.hicancan.studev.widget.WidgetRefreshWorker.refresh(application)
                    DeviceRefreshWorker.enqueue(application)
                }
                reloadPersonal()
            }
        }
        DeviceRefreshWorker.schedule(application)
        load()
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
    private suspend fun readCampus(repo: AcademicRepository) = withContext(Dispatchers.Default) {
        val term = async { repo.term() }
        val periods = async { repo.periods() }
        val classes = async { repo.classes() }
        val rooms = async { repo.rooms() }
        val calendar = async { repo.calendar() }
        val runs = async { repo.runs() }
        val teaching = term.await()
        AcademicState(repo, teaching, periods.await(), classes.await(),
            rooms = rooms.await(), calendar = calendar.await(), run = runs.await()[teaching.term])
    }
    fun chooseClass(id: String) {
        settings.update { it.copy(klass = id) }
        reloadPersonal()
    }

    // A release, the chosen schedule and its labs form one visible timetable. Never
    // publish a new term with an empty selection while its rows are still being read.
    private suspend fun loadSchedule(base: AcademicState) {
        val repo = requireNotNull(base.repository)
        val term = requireNotNull(base.term)
        val previous = state.value.repository
        val accounts = Accounts.get(getApplication())
        while (true) {
            val owner = accounts.current()?.id.orEmpty()
            settings.select(owner)
            tasks.select(owner)
            val prefs = settings.state.value
            val edits = prefs.timetableEdits(term.term)
            val catalog = if (edits.added.isNotEmpty() && base.catalog.isEmpty()) repo.catalog() else base.catalog
            val (selected, labs) = coroutineScope {
                val experiments = async { prefs.klass?.let { repo.personalLabs(it, prefs.labs) }.orEmpty() }
                repo.selection(prefs, term, catalog, base.classes) to experiments.await()
            }
            if (accounts.current()?.id.orEmpty() != owner || settings.state.value != prefs) continue
            currentCoroutineContext().ensureActive()
            val current = state.value
            if (current.repository !== previous) return
            check(selected.local.owner == owner)
            val target = if (repo === previous) current else base
            _state.value = target.copy(selected = selected, labs = labs, loadedClass = prefs.klass,
                catalog = catalog.ifEmpty { target.catalog }, busy = false, error = null,
                app = current.app, appRequired = current.appRequired)
            if (previous !== repo) {
                previous?.closeSearch()
                allMeetings?.cancel()
                allMeetings = null
            }
            syncPhone()
            refreshPersonal()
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
    private fun applyTimetableChange(change: (TimetableEdits) -> TimetableEdits) {
        val term = state.value.term?.term ?: return
        settings.updateTimetable(term, change)
        editing?.cancel()
        editing = viewModelScope.launch {
          try {
            val current = state.value
            val edits = settings.state.value.timetableEdits(term)
            val catalog = if (edits.added.isNotEmpty() && current.catalog.isEmpty()) {
                current.repository?.catalog() ?: return@launch
            } else current.catalog
            val repo = current.repository ?: return@launch
            val klass = settings.state.value.klass
            _state.update { now ->
                if (now.repository !== repo || now.term?.term != term || settings.state.value.klass != klass || settings.state.value.timetableEdits(term) != edits) return@update now
                now.copy(catalog = catalog, selected = now.selected.edit(settings.state.value, now.term, catalog))
            }
            loadLabs(repo, klass)
            syncPhone()
          } catch (e: CancellationException) { throw e }
          catch (_: Exception) { tell("课程目录尚未下载，修改已保存；请联网打开课表后重试。现有日历和提醒保持不变。") }
        }
    }
    /** Lab sources are selected independently of lecture attendance. */
    private suspend fun loadLabs(repo: AcademicRepository, klass: String?) {
        val effective = state.value.selected
        val labs = if (klass != null) repo.personalLabs(klass, settings.state.value.labs) else emptyList()
        _state.update { now -> if (now.repository === repo && settings.state.value.klass == klass && now.selected === effective) now.copy(labs = labs) else now }
    }
    fun setLabs(change: (top.hicancan.studev.me.LabChoices) -> top.hicancan.studev.me.LabChoices) {
        settings.update { it.copy(labs = change(it.labs)) }
        viewModelScope.launch { state.value.repository?.let { loadLabs(it, settings.state.value.klass) }; syncPhone() }
    }
    fun addTeachingClass(id: String) = applyTimetableChange { it.copy(added = (it.added + id).distinct()) }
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
    private var transfer: Job? = null
    private fun refreshPersonal() {
        val snapshot = state.value
        val local = snapshot.selected.local
        if (local.revision == null || transfer?.isActive == true) return
        val term = snapshot.term?.term ?: return
        transfer = viewModelScope.launch {
            try {
                val next = PlanStore(getApplication(), term).refresh(local)
                if (next != local && state.value.selected.local == local) reloadPersonal()
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { tell("个人日程未同步，已保留本机版本。请在我的日程里核对云端。") }
        }
    }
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
            try { loadSchedule(state.value) }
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
    fun skippedExams(state: AcademicState) = state.selected.skipped(settings.state.value, state.repository?.release?.exams)
    fun examAttendance(id: String, attending: Boolean) = examChoices(mapOf(id to attending))
    /** Takes exams away from one's own line (false) or brings them back (true). */
    fun examChoices(choices: Map<String, Boolean>) {
        val current = state.value
        val repo = current.repository ?: return
        if (current.selected.plan.exams != null) {
            savePersonal(current.selected.plan.attending(choices))
            return
        }
        val klass = settings.state.value.klass ?: return
        val term = repo.release.exams ?: return
        settings.updateExamAttendance(term, klass, choices)
        syncPhone()
    }
    fun sharedLine(): CampusLine? {
        val current = state.value
        val term = current.term ?: return null
        if (current.busy || current.error != null) return null
        val prefs = settings.state.value
        val shared = current.selected.forAssistant(prefs, term, current.catalog)
        return myLine(current.copy(selected = shared), prefs)
    }

    /** The visitor's own timeline, the same line the web draws. */
    fun myLine(state: AcademicState, settings: PersonalSettings, tasks: List<top.hicancan.studev.world.Task> = top.hicancan.studev.me.TaskStore.live(this.tasks.all.value)): CampusLine? {
        if (!state.readyFor(settings) || settings.owner != presence.value.owner) return null
        val term = state.term ?: return null
        val repo = state.repository ?: return null
        val grade = CampusLine.grade(state.classes.find { it.id == settings.klass }?.grade, term)
        return Courses.named(CampusLine(term, state.periods, state.selected.meetings, CourseCatalog.attendingLabs(state.labs, settings.labs), state.selected.attending(settings, repo.release.exams), state.holidays,
            settings.runPlan(term.term, state.run, grade), tasks,
            courseMeetings = (state.selected.base + state.selected.uncut).distinctBy { it.id }), settings.timetableEdits(term.term).names, settings.events)
    }
    private var allMeetings: Deferred<List<TeachingMeeting>>? = null
    /** Every meeting of the term, for viewing a teacher, a course or a room. */
    suspend fun meetings(): List<TeachingMeeting> {
        val repo = state.value.repository ?: return emptyList()
        val loading = allMeetings ?: viewModelScope.async { repo.meetings() }.also { allMeetings = it }
        return try { loading.await() } catch (e: CancellationException) { throw e } catch (e: Exception) { allMeetings = null; throw e }
    }
    fun setRun(change: (PersonalSettings) -> PersonalSettings) {
        val term = state.value.term?.term ?: return
        val rule = state.value.run ?: return
        updatePhone { change(it.scopedRun(term, rule)) }
    }
    fun updatePhone(change: (PersonalSettings) -> PersonalSettings) { settings.update(change); syncPhone() }
    /** Takes what a check found: the newer app, and the newer data when this app can read it. */
    private suspend fun take(found: Discovery): Boolean {
        _state.update { it.copy(app = found.app, appRequired = found.unreadable && found.appBehind) }
        val app = found.app
        if (app != null && found.appBehind && !found.unreadable && _update.value == null && announced.getInt("app", 0) < app.versionCode) {
            announced.edit().putInt("app", app.versionCode).apply()
            _update.value = UpdateNews.Found("发现新版本 ${app.versionName}", "当前 ${top.hicancan.studev.BuildConfig.VERSION_NAME}。新版本在浏览器里下载，安装后班级和设置都会保留。", app)
        }
        val repo = found.repository ?: return false
        val current = state.value.repository?.release
        if (current != null && !repo.release.newerThan(current)) return false
        loadSchedule(readCampus(repo))
        return true
    }
    /** Asked for: looks for a newer app and newer data, and says what it found in a dialog over whatever is open. */
    fun refresh() {
        if (_update.value == UpdateNews.Checking) return
        _update.value = UpdateNews.Checking
        viewModelScope.launch {
            val versions = { "App ${top.hicancan.studev.BuildConfig.VERSION_NAME} · 数据 ${state.value.repository?.release?.data_version.orEmpty()}" }
            val found = try { AcademicRepository.discover(getApplication(), settings.state.value.klass) } catch (e: CancellationException) { throw e } catch (_: Exception) { null }
            if (found == null) { _update.value = UpdateNews.Found("暂时连不上", "离线数据仍可使用，联网后再试。\n${versions()}"); return@launch }
            found.app?.let { announced.edit().putInt("app", maxOf(announced.getInt("app", 0), it.versionCode)).apply() }
            val fresh = try { take(found) } catch (e: CancellationException) { throw e } catch (_: Exception) {
                _update.value = UpdateNews.Found("新数据暂时无法读取", "继续使用当前数据，请稍后再试。\n${versions()}"); return@launch
            }
            val app = found.app
            _update.value = when {
                app != null && found.appBehind -> UpdateNews.Found("发现新版本 ${app.versionName}",
                    (if (fresh) "校园数据已更新。" else "") + "当前 ${top.hicancan.studev.BuildConfig.VERSION_NAME}。新版本在浏览器里下载，安装后班级和设置都会保留。", app)
                fresh -> UpdateNews.Found("校园数据已更新", versions())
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
                val events = if (expectedSettings.reminders || expectedSettings.calendar || expectedSettings.calendarExams) {
                    val timeline = myLine(snapshot, expectedSettings)
                    withContext(Dispatchers.Default) { timeline?.lessonsAndExams().orEmpty() }
                } else emptyList()
                if (snapshot.selected !== state.value.selected || settings.state.value != expectedSettings) return@launch
                DeviceSchedule.update(getApplication(), events, expectedSettings.klass, expectedSettings,
                    PhoneFacts(snapshot.calendar, snapshot.run, snapshot.term?.term))?.let { tell("已同步到手机日历") }
                CampusWidget.refreshAll(getApplication())
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { tell("同步未完成，请检查权限后重试") }
        }
    }
    fun calendar(enabled: Boolean) {
        settings.update { it.copy(calendar = enabled) }; syncPhone()
    }
}

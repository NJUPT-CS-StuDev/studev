package top.hicancan.studev.data

import top.hicancan.studev.me.PersonalSettings
import top.hicancan.studev.timetable.personal.*
import top.hicancan.studev.timetable.CatalogCourse
import top.hicancan.studev.timetable.Courses
import top.hicancan.studev.timetable.CourseCatalog
import top.hicancan.studev.world.CampusLine

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*
import java.io.File
import java.io.FileNotFoundException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLEncoder
import top.hicancan.studev.BuildConfig
import top.hicancan.studev.navigation.Wayfind
import java.io.IOException
import kotlin.coroutines.coroutineContext

internal fun DataRelease.newerThan(other: DataRelease) =
    version != other.version && java.time.Instant.parse(built_at) > java.time.Instant.parse(other.built_at)

/** One immutable release per reader. Files are fetched lazily, then kept for offline reads.
 * A remote release never falls back to a different release's shards. */
class AcademicRepository(context: Context, release: DataRelease, fetchBytes: (String) -> ByteArray = Companion::download) {
    private val context = context
    private val fetchBytes = fetchBytes
    private val campus = CampusV5Files(context.filesDir)
    val release = release
    private val checkedRetirement = java.util.concurrent.atomic.AtomicBoolean()
    private fun missing() { if (checkedRetirement.compareAndSet(false, true)) retired.tryEmit(release) }
    private val bundled: DataRelease by lazy { requirePackagedV5(packagedText(context)) }
    private val packagedRows by lazy {
        if (release.version == bundled.version) ClassRows { context.assets.open("data/$it") } else null
    }
    private fun component(path: String): Pair<String, String> = when {
        path.startsWith("space/") -> {
            require(path in V5_MAP_FILES) { "不支持的 v5 地图文件" }
            release.map_base to path.removePrefix("space/")
        }
        path.startsWith("knowledge/") -> release.knowledge_base to path.removePrefix("knowledge/")
        path.startsWith("search-base/") -> requireNotNull(release.search_stable_base) to path.removePrefix("search-base/")
        path.startsWith("search/") -> release.search_base to path.removePrefix("search/")
        path.startsWith("texts/") -> release.texts_base to path.removePrefix("texts/")
        else -> release.base to path
    }
    private fun address(path: String): String { val (base, relative) = component(path); return URI(BuildConfig.DATA_HOST).resolve(base).toString() + "/" + relative.split('/').joinToString("/") { encode(it) } }
    private fun local(path: String): File { val (base, relative) = component(path); return campus.resource(base,relative) }
    /** Keep the bundled pack in its uncompressed APK slice; updates use the versioned on-disk cache. */
    internal suspend fun twinFiles(): TwinFiles = withContext(Dispatchers.IO) {
        require(release.formats.twin == TwinFiles.FORMAT) { "不支持此版本的校园地图" }
        val resources = release.twin
        val map = "space/仙林/twin/"
        val manifestPath = map + "manifest.json"
        val packPath = map + "twin.pack"
        val isBundled = URI(release.map_base).path == URI(bundled.map_base).path
        fun checked(path: String, resource: TwinResource) {
            val configured = URI(BuildConfig.DATA_HOST).resolve(URI(release.map_base).let { URI(it.toString().trimEnd('/') + "/") })
            val location = configured.resolve(resource.url)
            val expected = URI(address(path))
            require(location.scheme == expected.scheme && location.host == expected.host && location.port == expected.port &&
                location.normalize().path == expected.path && location.rawUserInfo == null && location.rawFragment == null && location.rawQuery == null
                && resource.bytes in 1L..(256 * 1024 * 1024L) && resource.sha256.matches(Regex("[0-9a-f]{64}"))) {
                "校园地图发布清单无效"
            }
        }
        checked(manifestPath, resources.manifest)
        checked(packPath, resources.pack)
        val manifest = if (isBundled) context.assets.open("data/$manifestPath").use { it.readBytes() } else bytes(manifestPath)
        require(TwinFiles.digest(manifest.inputStream()) == resources.manifest.sha256 && manifest.size.toLong() == resources.manifest.bytes &&
            dataJson.decodeFromString<CampusWireFormat>(manifest.decodeToString()).format == TwinFiles.FORMAT) {
            "校园地图清单校验失败"
        }
        if (isBundled) {
            val slice = context.assets.openFd("data/$packPath").use { it.length }
            check(slice == resources.pack.bytes) { "校园地图包长度不符" }
            TwinFiles(manifest.decodeToString()) { context.assets.openFd("data/$packPath") }
        } else {
            val file = local(packPath)
            if (!file.isFile) bytes(packPath)
            require(file.length() == resources.pack.bytes &&
                file.inputStream().use(TwinFiles::digest) == resources.pack.sha256) { "校园地图包校验失败" }
            TwinFiles(manifest.decodeToString()) {
                android.content.res.AssetFileDescriptor(
                    android.os.ParcelFileDescriptor.open(file, android.os.ParcelFileDescriptor.MODE_READ_ONLY), 0, file.length(),
                )
            }
        }
    }
    /** A knowledge picture, named by its full address on one of the hosts the knowledge release lists; kept on disk. */
    suspend fun media(address: String, hosts: List<String>): ByteArray? = withContext(Dispatchers.IO) {
        if (hosts.none { address.startsWith("$it/") }) return@withContext null
        val name = java.security.MessageDigest.getInstance("SHA-256").digest(address.toByteArray()).joinToString("") { "%02x".format(it) }
        val file = File(context.cacheDir, "campus-v5/knowledge-media/$name")
        if (file.isFile) return@withContext file.readBytes()
        val bytes = try { fetchBytes(address) } catch (e: IOException) { return@withContext null }
        file.parentFile?.mkdirs(); file.writeBytes(bytes)
        bytes
    }
    suspend fun bytes(path: String): ByteArray = withContext(Dispatchers.IO) {
        require(path.isNotBlank() && !path.startsWith('/') && path.none { it in "\\:%?#" } && path.split('/').none { it == ".." || it == "." || it.isEmpty() })
        val file = local(path)
        // Coalesce same-file reads across repository instances without a single
        // release-wide lock blocking all unrelated data behind one download.
        val lock = locks[(file.absolutePath.hashCode() and Int.MAX_VALUE) % locks.size]
        lock.withLock {
        coroutineContext.ensureActive()
        // The bundled release is already local. Do not wait for the network to use it.
        val sameComponent = when {
            path.startsWith("space/") -> URI(release.map_base).path == URI(bundled.map_base).path
            path.startsWith("knowledge/") -> URI(release.knowledge_base).path == URI(bundled.knowledge_base).path
            path.startsWith("search/") -> URI(release.search_base).path == URI(bundled.search_base).path
            else -> release.version == bundled.version
        }
        if (sameComponent) {
            val local = try { context.assets.open("data/$path").use { it.readBytes() } } catch (_: FileNotFoundException) { null }
            if (local != null) return@withLock local
        }
        if (file.isFile) return@withLock file.readBytes()
        val bytes = try { fetchBytes(address(path)) }
        catch (e: FileNotFoundException) { missing(); throw e }
        catch (e: IOException) { throw DataUnavailableException(e) }
        if (path.endsWith(".json")) Json.parseToJsonElement(bytes.decodeToString())
        file.parentFile!!.mkdirs()
        val pending = File(file.parentFile, "${file.name}.${java.util.UUID.randomUUID()}.pending")
        try {
            pending.writeBytes(bytes)
            check(pending.renameTo(file)) { "无法保存离线数据" }
        } finally { pending.delete() }
        bytes
    } }
    private fun packPath(pack: String): String {
        val local = Regex("pack-[0-9]+[.]bin")
        if (local.matches(pack)) return "search/$pack"
        val base = URI(requireNotNull(release.search_stable_base)).path.substringAfterLast('/')
        val stable = pack.removePrefix("../$base/")
        require(stable != pack && local.matches(stable)) { "校园搜索包地址无效" }
        return "search-base/$stable"
    }
    private val engine = lazy { top.hicancan.studev.search.NativeSearch({ bytes("search/$it") }, { pack, spans -> blocks(packPath(pack), spans) }) }
    /** This release's search engine, shared by the search page and the assistant; [closeSearch] lets it go when a
     * newer reader takes over (the native bindings free nothing on their own). */
    internal val search by engine
    fun closeSearch() { if (engine.isInitialized()) engine.value.close() }
    /** Byte ranges of an immutable file, each kept on disk so a query works offline next time. The ones not yet kept
     * are read from the network together: neighbours (within [GAP_BYTES]) share one range request. */
    suspend fun blocks(path: String, spans: List<Pair<Long, Int>>): List<ByteArray> = withContext(Dispatchers.IO) {
        require(spans.all { (offset, length) -> offset >= 0 && length > 0 && offset <= Long.MAX_VALUE - length })
        val prefix = component(path).first
        val bundledBase = if (path.startsWith("search-base/")) bundled.search_stable_base else bundled.search_base
        if (bundledBase != null && URI(prefix).path == URI(bundledBase).path) {
            val bundle = try { context.assets.open("data/$path").use { it.readBytes() } } catch (_: FileNotFoundException) { null }
            if (bundle != null) return@withContext spans.map { (offset, length) ->
                if (offset > bundle.size || length > bundle.size - offset) throw DataCorruptionException("随应用发布的搜索索引不完整")
                bundle.copyOfRange(offset.toInt(), offset.toInt() + length)
            }
        }
        val whole = local(path)
        if (whole.isFile) return@withContext java.io.RandomAccessFile(whole, "r").use { input ->
            spans.map { (offset, length) ->
                if (offset > input.length() || length > input.length() - offset) throw DataCorruptionException("离线搜索数据不完整")
                input.seek(offset)
                ByteArray(length).also(input::readFully)
            }
        }
        val files = spans.map { (offset, _) -> File(local(path).absolutePath + ".$offset") }
        val out = arrayOfNulls<ByteArray>(spans.size)
        spans.forEachIndexed { i, (_, length) ->
            if (files[i].isFile) out[i] = files[i].readBytes().also { if (it.size != length) throw DataCorruptionException("离线搜索数据不完整") }
        }
        val missing = spans.indices.filter { out[it] == null }.sortedBy { spans[it].first }
        val groups = mutableListOf<MutableList<Int>>()
        for (i in missing) {
            val last = groups.lastOrNull()?.let { group -> group.maxOf { spans[it].first + spans[it].second } }
            if (last != null && spans[i].first <= last + GAP_BYTES) groups.last().add(i) else groups.add(mutableListOf(i))
        }
        val address = address(path)
        coroutineScope { groups.map { group -> async {
            coroutineContext.ensureActive()
            val start = spans[group.first()].first
            val end = group.maxOf { spans[it].first + spans[it].second }
            val bytes = try { download(address, start, (end - start).toInt()) }
            catch (e: FileNotFoundException) { missing(); throw e }
            catch (e: IOException) { throw DataUnavailableException(e) }
            for (i in group) {
                val (offset, length) = spans[i]
                val part = bytes.copyOfRange((offset - start).toInt(), (offset - start).toInt() + length)
                val file = files[i]
                file.parentFile!!.mkdirs()
                val pending = File(file.parentFile, "${file.name}.${java.util.UUID.randomUUID()}.pending")
                try { pending.writeBytes(part); check(pending.renameTo(file) || file.isFile) { "无法保存离线数据" } } finally { pending.delete() }
                out[i] = part
            }
        } }.awaitAll() }
        out.map { it!! }
    }
    // A data release reaches every install at once: a field added to a published file must not stop an older app reading it.
    suspend inline fun <reified T> read(path: String): T = withContext(Dispatchers.Default) { dataJson.decodeFromString(bytes(path).decodeToString()) }
    suspend fun term() = read<TeachingTerm>("teaching/${release.teaching}/term.json")
    suspend fun periods() = read<List<TeachingPeriod>>("teaching/${release.teaching}/periods.json")
    suspend fun classes() = read<List<TeachingClass>>("teaching/${release.teaching}/classes.json")
    suspend fun coursePlans() = withContext(Dispatchers.Default) { read<InformationEntityFile>("entities/information.json").items
        .filter { it["subtype"]?.jsonPrimitive?.content == "information:course-plan" }
        .map { Json.decodeFromJsonElement<CoursePlan>(it) } }
    suspend fun teachingClasses() = withContext(Dispatchers.Default) { read<AgentEntityFile>("entities/agent.json").items.filter { it.subtype == "agent:teaching-class" } }
    private fun enrichMeetings(meetings: List<TeachingMeeting>, groups: Map<String, AgentEntity>): List<TeachingMeeting> =
        meetings.map { meeting ->
            groups[meeting.teaching_class.id]?.let { group ->
                meeting.copy(teaching_class = TeachingGroup(group.id, group.names.firstOrNull(), group.size, group.enrolled, group.capacity))
            } ?: meeting
        }
    suspend fun meetings(): List<TeachingMeeting> = withContext(Dispatchers.Default) {
        val groups = teachingClasses().associateBy { it.id }
        enrichMeetings(read<List<TeachingMeeting>>("teaching/${release.teaching}/meetings.json"), groups)
    }
    suspend fun catalog(): List<top.hicancan.studev.timetable.CatalogCourse> =
        withContext(Dispatchers.Default) { top.hicancan.studev.timetable.CourseCatalog.groupCatalog(meetings(), coursePlans()) }
    suspend fun schedule(id: String): List<TeachingMeeting> = withContext(Dispatchers.Default) {
        val local = packagedRows
        val groups = async {
            (local?.read<AgentEntity>("entities/agent", id)?.filter { it.subtype == "agent:teaching-class" }
                ?: teachingClasses()).associateBy { it.id }
        }
        val term = "teaching/${release.teaching}"
        val meetings = local?.read<TeachingMeeting>("$term/meetings", id)
            ?: read<ClassSchedule>("$term/classes/$id.json").meetings
        enrichMeetings(meetings, groups.await())
    }
    suspend fun allExams(): List<Exam> = release.exams?.let { read<List<Exam>>("exams/$it/exams.json") }.orEmpty()
    suspend fun examIndex() = release.exams?.let { read<ExamIndex>("exams/$it/index.json") }
    suspend fun exams(id: String): List<Exam> {
        val term = release.exams ?: return emptyList()
        if (examIndex()?.classes?.contains(id) != true) return emptyList()
        return packagedRows?.read<Exam>("exams/$term/exams", id) ?: read<ClassExams>("exams/$term/classes/$id.json").exams
    }
    suspend fun allLabs(): List<Lab> = release.labs?.let { read<List<Lab>>("labs/$it/labs.json") }.orEmpty()
    suspend fun labIndex() = release.labs?.let { read<LabIndex>("labs/$it/index.json") }
    /** A class's lab sittings; a class with none has no file. */
    suspend fun labs(id: String): List<Lab> {
        val term = release.labs ?: return emptyList()
        if (labIndex()?.classes?.contains(id) != true) return emptyList()
        return packagedRows?.read<Lab>("labs/$term/labs", id) ?: read<ClassLabs>("labs/$term/classes/$id.json").labs
    }
    /**
     * Lab sources are independent of lecture attendance: one's own class and explicitly selected extra classes.
     * If these external files cannot be fetched, the teaching-office timetable still stands on its own.
     */
    suspend fun personalLabs(id: String, choices: top.hicancan.studev.me.LabChoices): List<Lab> {
        val own = try { labs(id) } catch (_: DataUnavailableException) { emptyList() }
        val extra = if (choices.classes.isEmpty()) emptyList() else try { allLabs() } catch (_: DataUnavailableException) { emptyList() }
        return top.hicancan.studev.timetable.CourseCatalog.effectiveLabs(own, choices.classes, extra)
    }
    suspend fun examRecord(id: String): ExamRecord {
        val index = examIndex() ?: return ExamRecord(emptyList(), emptyList(), null, emptyList())
        if (id !in index.classes) return ExamRecord(emptyList(), index.sources, index.checked, index.history)
        val changes = packagedRows?.read<ExamChange>("exams/${release.exams}/changes", id)
            ?: read<ClassExams>("exams/${release.exams}/classes/$id.json").changes
        return ExamRecord(changes, index.sources, index.checked, index.history)
    }
    suspend fun selection(settings: PersonalSettings, term: TeachingTerm, catalog: List<CatalogCourse>, classes: List<TeachingClass>): Selection = coroutineScope {
        val local = PlanStore(context, term.term).read()
        val klass = settings.klass?.takeIf { id -> classes.any { it.id == id } }
        val reference = async { klass?.let { exams(it) }.orEmpty() }
        val courses = async { klass?.let { schedule(it) }.orEmpty() }
        val rows = project(local.plan)
        val published = courses.await()
        Selection(local, rows, published, if (local.plan.courses != null) rows.meetings else published,
            reference = reference.await()).edit(settings, term, catalog)
    }

    suspend fun line(settings: PersonalSettings, tasks: List<top.hicancan.studev.world.Task> = emptyList()): CampusLine {
        val term = term()
        val edits = settings.timetableEdits(term.term)
        val classes = classes()
        val grade = CampusLine.grade(classes.find { it.id == settings.klass }?.grade, term)
        val own = selection(settings, term, if (edits.added.isEmpty()) emptyList() else catalog(), classes)
        val labs = settings.klass?.let { personalLabs(it, settings.labs) }.orEmpty()
        return Courses.named(CampusLine(term, periods(), own.meetings, CourseCatalog.attendingLabs(labs, settings.labs),
            own.attending(settings, release.exams), CampusLine.holidays(calendar()), settings.runPlan(term.term, runs()[term.term], grade), tasks,
            courseMeetings = (own.base + own.uncut).distinctBy { it.id }), edits.names, settings.events)
    }
    private val lenient = dataJson
    suspend fun calendar() = withContext(Dispatchers.Default) { lenient.decodeFromString<top.hicancan.studev.world.CalendarFile>(bytes("calendar.json").decodeToString()).terms }
    suspend fun materials() = withContext(Dispatchers.Default) { lenient.decodeFromString<List<top.hicancan.studev.world.CourseMaterials>>(bytes("materials.json").decodeToString()) }
    suspend fun runs() = withContext(Dispatchers.Default) { lenient.decodeFromString<Map<String, top.hicancan.studev.world.MorningRun>>(bytes("morning-run.json").decodeToString()) }
    suspend fun rooms() = read<RoomIndex>("rooms/index.json")
    suspend fun roomDay(term: String, date: String): RoomDay? = try { read<RoomDay>("rooms/$term/$date.json") } catch (_: FileNotFoundException) { null }
    companion object {
        internal val retired = kotlinx.coroutines.flow.MutableSharedFlow<DataRelease>(extraBufferCapacity = 1)
        private val locks = Array(64) { Mutex() }
        private val V5_MAP_FILES = setOf("space/仙林/entities.json","space/仙林/model.json","space/仙林/network.json",
            "space/仙林/twin/manifest.json","space/仙林/twin/twin.pack")
        /** A gap between two wanted blocks this small is cheaper to read through than to ask for twice. */
        private const val GAP_BYTES = 16L * 1024
        private fun encode(value: String) = URLEncoder.encode(value, "UTF-8").replace("+", "%20")
        fun download(address: String, offset: Long? = null, length: Int = 0, connectTimeoutMs: Int = 8_000): ByteArray {
            val url = URI(address).toURL()
            require(url.protocol == "https" || (BuildConfig.DEBUG && url.protocol == "http" && address.startsWith(BuildConfig.DATA_HOST + "/")))
            val connection = url.openConnection() as HttpURLConnection
            connection.connectTimeout = connectTimeoutMs; connection.readTimeout = minOf(connectTimeoutMs, 15_000)
            connection.setRequestProperty("User-Agent", "studev-android")
            if (offset != null) {
                connection.useCaches = false
                connection.setRequestProperty("Range", "bytes=$offset-${offset + length - 1}")
            }
            try {
                if (connection.responseCode == 404) throw FileNotFoundException(address)
                if (connection.responseCode !in 200..299) throw IOException("数据请求失败：${connection.responseCode}")
                val body = connection.inputStream.use { it.readBytes() }
                if (offset == null) return body
                if (connection.responseCode == 206) {
                    val expected = "bytes $offset-${offset + length - 1}/"
                    if (body.size != length || connection.getHeaderField("Content-Range")?.startsWith(expected) != true) {
                        throw DataCorruptionException("服务器返回的搜索数据范围不完整")
                    }
                    return body
                }
                if (offset > body.size.toLong() || length > body.size.toLong() - offset) throw DataCorruptionException("服务器返回的搜索数据不完整")
                return body.copyOfRange(offset.toInt(), offset.toInt() + length)
            } finally { connection.disconnect() }
        }
        private fun packagedText(context: Context) = context.assets.open("data/release.json").bufferedReader().use { it.readText() }
        private fun requirePackagedV5(text: String): DataRelease =
            requireNotNull(releaseFromManifest(text)?.takeIf(::readable)) { "缺少可用的 v5 校园数据" }

        suspend fun open(context: Context, onDownload: (() -> Unit)? = null,
                         getPackaged: () -> String = { packagedText(context) }): AcademicRepository = withContext(Dispatchers.IO) {
            val packaged = requirePackagedV5(getPackaged())
            val saved = CampusV5Files(context.filesDir).active
            // An upgrade can carry a more recent complete snapshot than the previous install.
            val active = runCatching {
                releaseFromManifest(saved.readText())?.takeIf { readable(it) && it.newerThan(packaged) }
            }.getOrNull()
            AcademicRepository(context.applicationContext, active ?: packaged) { address ->
                onDownload?.invoke()
                download(address)
            }
        }
        suspend fun bundled(context: Context): AcademicRepository = withContext(Dispatchers.IO) {
            AcademicRepository(context.applicationContext, requirePackagedV5(packagedText(context)))
        }
        /**
         * Native v5 consumes only its isolated campus release. A mismatched release is reported as unreadable
         * rather than inheriting the web version's data address or mixing map and routing bundles.
         */
        suspend fun discover(context: Context, klass: String? = null): Discovery? =
            discover(context,klass) { address, timeout -> download(address, connectTimeoutMs = timeout) }

        internal suspend fun discover(context: Context, klass: String?, get: (String,Int) -> ByteArray): Discovery? = coroutineScope {
            // Application updates and campus snapshots have independent lifecycles.
            val runtimeFile = CampusV5Files(context.filesDir).runtime
            val cached = withContext(Dispatchers.IO) { runCatching { appRuntime(runtimeFile.readText()) }.getOrNull() }
            val entry = campusReleaseEntry(BuildConfig.DATA_HOST)
            val pending = async(Dispatchers.IO) { try { get(entry,8_000).decodeToString() } catch (_: IOException) { null } }
            val runtime = withContext(Dispatchers.IO) {
                try {
                    val fresh = get("${BuildConfig.SITE_ORIGIN}/app-release.json",2_500).decodeToString()
                    val parsed = appRuntime(fresh)
                    runtimeFile.parentFile?.mkdirs(); runtimeFile.writeText(fresh)
                    parsed
                } catch (e: CancellationException) { throw e } catch (_: Exception) { cached }
            }
            val app = runtime?.android
            val text = pending.await()
            if (text == null) return@coroutineScope runtime?.android?.let { Discovery(it, null, unreadable = false) }
            withContext(Dispatchers.IO) { try {
                val release = releaseFromManifest(text)?.takeIf(::readable) ?: return@withContext Discovery(app, null, unreadable = true)
                val current = open(context)
                if (!release.newerThan(current.release)) return@withContext Discovery(app, current, unreadable = false)
                val at = URI(entry)
                Discovery(app, activate(context, release.copy(base = at.resolve(release.base).toString(),
                    map_base = at.resolve(release.map_base).toString(), knowledge_base = at.resolve(release.knowledge_base).toString(),
                    search_base = at.resolve(release.search_base).toString(),
                    search_stable_base = release.search_stable_base?.let { at.resolve(it).toString() }, texts_base = at.resolve(release.texts_base).toString()), klass) { address -> get(address,8_000) }, unreadable = false)
            } catch (e: CancellationException) { throw e }
            catch (_: kotlinx.serialization.SerializationException) { Discovery(app, null, unreadable = true) }
            catch (_: IllegalArgumentException) { Discovery(app, null, unreadable = true) }
            catch (_: IOException) { Discovery(app, null, unreadable = false) } }
        }
        private fun componentBase(value: String, prefix: String): Boolean = runCatching {
            val uri = URI(value)
            (uri.scheme == null && uri.rawAuthority == null || uri.scheme == "https" && uri.host != null) && uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null
                && Regex("/$prefix/v5-[A-Za-z0-9._-]+").matches(uri.path)
        }.getOrDefault(false)
        /** The exact v5 formats, including the format advertised by the loaded native search kernel. */
        private fun readable(release: DataRelease) = release.formats.search == top.hicancan.search.bundleFormat()
        private fun validRelease(release: DataRelease) = release.formats.supportsNativeV5()
            && hasV5Address(release.version,release.map_base) && Regex("v5-[A-Za-z0-9._-]+").matches(release.version) && runCatching { val base = URI(release.base); base.path == "/data/${release.version}" && (base.scheme == null || base.scheme == "https") && base.rawUserInfo == null && base.rawQuery == null && base.rawFragment == null }.getOrDefault(false)
            && componentBase(release.map_base, "space") && componentBase(release.knowledge_base, "knowledge")
            && componentBase(release.search_base, "search")
            && (release.search_stable_base?.let { it != release.search_base && componentBase(it, "search") } ?: true) && componentBase(release.texts_base, "texts")
        private suspend fun activate(context: Context, release: DataRelease, klass: String?, get: (String) -> ByteArray): AcademicRepository {
            require(validRelease(release))
            val repository = AcademicRepository(context.applicationContext, release, get)
            val (term, classes) = coroutineScope {
                val map = async {
                    require(dataJson.decodeFromString<CampusWireFormat>(repository.bytes("search/manifest.json").decodeToString()).format == SEARCH_FORMAT) {
                        "搜索版本与 v5 发布不符"
                    }
                    repository.twinFiles().openPack().use { require(it.length == release.twin.pack.bytes) }
                    try { Wayfind.load(repository).close() }
                    catch (e: CancellationException) { throw e }
                    catch (e: IOException) { throw e }
                    catch (e: Exception) { throw IllegalArgumentException("校园线路数据无效",e) }
                }
                val term = async { repository.term() }
                val classes = async { repository.classes() }
                awaitAll(async { repository.periods() }, async { repository.rooms() },
                    async { repository.examIndex() }, async { repository.labIndex() },
                    async { repository.calendar() }, async { repository.runs() },
                    async { repository.coursePlans() }, async { repository.teachingClasses() })
                map.await()
                term.await() to classes.await()
            }
            if (klass != null) {
                coroutineScope {
                    awaitAll(async {
                        if (classes.any { it.id == klass }) {
                            repository.schedule(klass)
                            val user = top.hicancan.studev.me.CampusSettings(context).state.value
                            if (user.labs.classes.isNotEmpty()) repository.allLabs()
                            if (user.timetableEdits(term.term).added.isNotEmpty()) repository.catalog()
                        }
                    }, async { repository.exams(klass) }, async { repository.labs(klass) })
                }
            }
            CampusV5Files(context.filesDir).activate(Json.encodeToString(release))
            top.hicancan.studev.widget.WidgetRefreshWorker.refresh(context)
            return repository
        }
        internal fun releaseFromManifest(text: String): DataRelease? = runCatching {
            dataJson.decodeFromString<DataRelease>(text).takeIf(::validRelease)
        }.getOrNull()
    }
}

/** Missing downloads never erase the bundled map or another release's cache. */
class DataUnavailableException(cause: Exception) : IOException(
    "这份数据尚未下载，或新版本还未发布。校园地图可离线使用，请联网后重试。"
) {
    init { initCause(cause) }
}

class DataCorruptionException(message: String) : IllegalStateException(message)

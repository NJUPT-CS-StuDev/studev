package cn.studev.data

import cn.studev.widget.WidgetRefreshWorker
import cn.studev.world.CalendarFile
import cn.studev.world.CalendarTerm
import cn.studev.world.semesterOn
import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*
import java.io.File
import java.io.FileNotFoundException
import java.net.HttpURLConnection
import java.net.URI
import java.util.concurrent.atomic.AtomicReference
import java.net.URLEncoder
import cn.studev.BuildConfig
import cn.studev.navigation.Wayfind
import java.io.IOException
import kotlin.coroutines.coroutineContext

internal fun DataRelease.newerThan(other: DataRelease): Boolean {
    if (version == other.version) return false
    val order = java.time.Instant.parse(built_at).compareTo(java.time.Instant.parse(other.built_at))
    return order > 0 || order == 0 && version > other.version
}

/** One immutable release per reader. Files are fetched lazily, then kept for offline reads.
 * A remote release never falls back to a different release's shards. */
class AcademicRepository internal constructor(
    internal val context: Context,
    val release: DataRelease,
    private val bundled: DataRelease,
    private val year: AtomicReference<CalendarFile?> = AtomicReference(),
    private val fetchBytes: (String) -> ByteArray = Companion::download,
) {
    /** All semester and offline views of this release share one calendar and its complete editorial edition. */
    private val edition get() = checkNotNull(year.get()) { "尚未读取校历" }
    val guide get() = edition.guide
    val help get() = edition.help
    /** First draw and local edits only open installed files. Network reads run separately. */
    internal val stored by lazy { AcademicRepository(context, release, bundled, year) { throw IOException("未保存此项校园数据") } }
    internal fun forSemester(semester: CalendarTerm?): AcademicRepository {
        val ref = semester?.schedule ?: return this
        val id = ref.teaching
        require(id == release.teaching.substringBeforeLast('-') + "-" + semester.number && semester.number in 1..2)
        val scoped = release.copy(teaching = id, exams = id.takeIf { ref.exams }, labs = id.takeIf { ref.labs }, rooms = id)
        return if (scoped == release) this else AcademicRepository(context, scoped, bundled, year, fetchBytes)
    }
    val examTerm get() = release.exams?.takeIf { it == release.teaching }
    val labTerm get() = release.labs?.takeIf { it == release.teaching }
    private val campus = CampusV5Files(context.filesDir)
    private val checkedRetirement = java.util.concurrent.atomic.AtomicBoolean()
    private fun missing() { if (checkedRetirement.compareAndSet(false, true)) retired.tryEmit(release) }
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
    private fun File.readLock() = locks[(absolutePath.hashCode() and Int.MAX_VALUE) % locks.size]

    suspend fun bytes(path: String): ByteArray = withContext(Dispatchers.IO) {
        require(path.isNotBlank() && !path.startsWith('/') && path.none { it in "\\:%?#" } && path.split('/').none { it == ".." || it == "." || it.isEmpty() })
        val file = local(path)
        // Coalesce same-file reads across repository instances without a single
        // release-wide lock blocking all unrelated data behind one download.
        file.readLock().withLock {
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
    private val engine = lazy { cn.studev.search.NativeSearch({ bytes("search/$it") }, { pack, spans -> blocks(packPath(pack), spans) }) }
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
    @PublishedApi internal suspend fun <T> decode(path: String, parse: (String) -> T): T = withContext(Dispatchers.Default) {
        val observed = bytes(path)
        try { parse(observed.decodeToString()) }
        catch (failure: IllegalArgumentException) {
            // A later retry may already have replaced the rejected bytes.
            withContext(Dispatchers.IO) {
                val file = local(path)
                file.readLock().withLock {
                    if (file.isFile && file.readBytes().contentEquals(observed)) file.delete()
                }
            }
            throw failure
        }
    }

    suspend inline fun <reified T> read(path: String): T = decode(path) { dataJson.decodeFromString<T>(it) }
    @Volatile private var semester: TeachingTerm? = null
    suspend fun term() = semester ?: read<TeachingTerm>("teaching/${release.teaching}/term.json").also { semester = it }
    internal suspend fun timetableRoot(): String {
        require(term().observed_at != null) { "本学期暂无班级课表" }
        return "teaching/${release.teaching}"
    }
    suspend fun periods() = read<List<TeachingPeriod>>("teaching/${release.teaching}/periods.json")
    suspend fun classes() = read<List<TeachingClass>>("${timetableRoot()}/classes.json")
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
        val term = timetableRoot()
        val groups = ScheduleReads().read(ScheduleSource.CourseLinks) { teachingClasses() }.orEmpty().associateBy { it.id }
        enrichMeetings(read<List<TeachingMeeting>>("$term/meetings.json"), groups)
    }
    suspend fun catalog(): List<cn.studev.timetable.CatalogCourse> =
        withContext(Dispatchers.Default) { cn.studev.timetable.CourseCatalog.groupCatalog(meetings(), ScheduleReads().read(ScheduleSource.CourseLinks) { coursePlans() }.orEmpty()) }
    suspend fun schedule(id: String): List<TeachingMeeting> = withContext(Dispatchers.Default) {
        val term = timetableRoot()
        val local = packagedRows
        val groups = async {
            ScheduleReads().read(ScheduleSource.CourseLinks) { local?.read<AgentEntity>("entities/agent", "${release.teaching}/$id")?.filter { it.subtype == "agent:teaching-class" }
                ?: teachingClasses() }.orEmpty().associateBy { it.id }
        }
        val meetings = local?.read<TeachingMeeting>("$term/meetings", id)
            ?: decode("$term/classes/$id.json") { text ->
                dataJson.decodeFromString<ClassSchedule>(text).also { require(it.klass.id == id) }.meetings
            }
        enrichMeetings(meetings, groups.await())
    }
    suspend fun allExams(): List<Exam> = examTerm?.let { read<List<Exam>>("exams/$it/exams.json") }.orEmpty()
    suspend fun examIndex() = examTerm?.let { read<ExamIndex>("exams/$it/index.json") }
    suspend fun exams(id: String): List<Exam> {
        val term = examTerm ?: return emptyList()
        if (examIndex()?.classes?.contains(id) != true) return emptyList()
        return packagedRows?.read<Exam>("exams/$term/exams", id) ?: read<ClassExams>("exams/$term/classes/$id.json").exams
    }
    suspend fun allLabs(): List<Lab> = labTerm?.let { read<List<Lab>>("labs/$it/labs.json") }.orEmpty()
    suspend fun labIndex() = labTerm?.let { read<LabIndex>("labs/$it/index.json") }
    /** A class's lab sittings; a class with none has no file. */
    suspend fun labs(id: String): List<Lab> {
        val term = labTerm ?: return emptyList()
        if (labIndex()?.classes?.contains(id) != true) return emptyList()
        return packagedRows?.read<Lab>("labs/$term/labs", id) ?: read<ClassLabs>("labs/$term/classes/$id.json").labs
    }
    suspend fun examRecord(id: String?): ExamRecord {
        val index = examIndex() ?: return ExamRecord(emptyList(), emptyList(), null, emptyList())
        if (id == null || id !in index.classes) return ExamRecord(emptyList(), index.sources, index.checked, index.history)
        val changes = packagedRows?.read<ExamChange>("exams/${release.exams}/changes", id)
            ?: read<ClassExams>("exams/${release.exams}/classes/$id.json").changes
        return ExamRecord(changes, index.sources, index.checked, index.history)
    }
    suspend fun calendar(): List<CalendarTerm> {
        year.get()?.let { return it.terms }
        val file = read<CalendarFile>("calendar.json")
        return file.copy(terms = file.terms.sortedBy { it.start }).also { year.set(it) }.terms
    }
    suspend fun materials() = read<List<cn.studev.world.CourseMaterials>>("materials.json")
    suspend fun runs() = read<Map<String, cn.studev.world.MorningRun>>("morning-run.json")
    suspend fun rooms() = read<RoomIndex>("rooms/index.json")
    suspend fun roomDay(date: String): RoomDay? = try {
        val id = forSemester(calendar().semesterOn(java.time.LocalDate.parse(date))).release.rooms
        read<RoomDay>("rooms/$id/$date.json")
    } catch (_: FileNotFoundException) { null }
    companion object {
        internal val retired = kotlinx.coroutines.flow.MutableSharedFlow<DataRelease>(extraBufferCapacity = 1)
        private val locks = Array(64) { Mutex() }
        private val activation = Mutex()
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
            requireNotNull(releaseFromManifest(text)) { "缺少可用的 v5 校园数据" }

        suspend fun open(context: Context, onDownload: (() -> Unit)? = null,
                         getPackaged: () -> String = { packagedText(context) }): AcademicRepository = withContext(Dispatchers.IO) {
            val packaged = requirePackagedV5(getPackaged())
            val saved = CampusV5Files(context.filesDir).active
            // An upgrade can carry a more recent complete snapshot than the previous install.
            val active = runCatching {
                releaseFromManifest(saved.readText())?.takeIf { it.newerThan(packaged) }
            }.getOrNull()
            fun reader(release: DataRelease) = AcademicRepository(context.applicationContext, release, packaged) { address ->
                onDownload?.invoke()
                download(address)
            }
            // Pre-upgrade snapshots can lack an editorial edition. Never mix them with bundled copy.
            if (active != null) {
                val cached = reader(active)
                try {
                    cached.stored.calendar()
                    return@withContext cached
                } catch (_: IOException) {
                    // The saved pointer outlived its calendar.
                } catch (_: IllegalArgumentException) {
                    // The installed app has a newer contract.
                }
            }
            reader(packaged).also { it.stored.calendar() }
        }
        suspend fun bundled(context: Context): AcademicRepository = withContext(Dispatchers.IO) {
            val release = requirePackagedV5(packagedText(context))
            AcademicRepository(context.applicationContext, release, release).also { it.stored.calendar() }
        }
        /** Only the campus host selects the active snapshot. An unavailable host leaves local files intact. */
        suspend fun discover(context: Context, klass: String? = null): AcademicRepository? =
            discover(context, klass) { address, timeout -> download(address, connectTimeoutMs = timeout) }

        internal suspend fun discover(context: Context, klass: String?, get: (String,Int) -> ByteArray): AcademicRepository? =
            withContext(Dispatchers.IO) {
                val entry = campusReleaseEntry(BuildConfig.DATA_HOST)
                val text = try { get(entry, 8_000).decodeToString() } catch (_: IOException) { return@withContext null }
                val release = requireNotNull(releaseFromManifest(text)) { "无法读取当前校园数据" }
                val current = open(context)
                if (!release.newerThan(current.release)) return@withContext current
                val at = URI(entry)
                activate(context, current.bundled, release.copy(base = at.resolve(release.base).toString(),
                    map_base = at.resolve(release.map_base).toString(), knowledge_base = at.resolve(release.knowledge_base).toString(),
                    search_base = at.resolve(release.search_base).toString(),
                    search_stable_base = release.search_stable_base?.let { at.resolve(it).toString() },
                    texts_base = at.resolve(release.texts_base).toString()), klass) { address -> get(address,8_000) }
            }
        private fun componentBase(value: String, prefix: String): Boolean = runCatching {
            val uri = URI(value)
            (uri.scheme == null && uri.rawAuthority == null || uri.scheme == "https" && uri.host != null) && uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null
                && Regex("/$prefix/v5-[A-Za-z0-9._-]+").matches(uri.path)
        }.getOrDefault(false)
        private fun validRelease(release: DataRelease) = release.formats.supportsNativeV5()
            && hasV5Address(release.version,release.map_base) && Regex("v5-[A-Za-z0-9._-]+").matches(release.version) && runCatching { val base = URI(release.base); base.path == "/data/${release.version}" && (base.scheme == null || base.scheme == "https") && base.rawUserInfo == null && base.rawQuery == null && base.rawFragment == null }.getOrDefault(false)
            && componentBase(release.map_base, "space") && componentBase(release.knowledge_base, "knowledge")
            && componentBase(release.search_base, "search")
            && (release.search_stable_base?.let { it != release.search_base && componentBase(it, "search") } ?: true) && componentBase(release.texts_base, "texts")
        private suspend fun activate(context: Context, bundled: DataRelease, release: DataRelease, klass: String?, get: (String) -> ByteArray): AcademicRepository {
            require(validRelease(release))
            val repository = AcademicRepository(context.applicationContext, release, bundled, fetchBytes = get)
            val reads = ScheduleReads()
            coroutineScope {
                val map = async {
                    val format = dataJson.decodeFromString<CampusWireFormat>(repository.bytes("search/manifest.json").decodeToString()).format
                    require(format == release.formats.search && format == top.hicancan.search.bundleFormat()) {
                        "搜索版本与 v5 发布不符"
                    }
                    repository.twinFiles().openPack().use { require(it.length == release.twin.pack.bytes) }
                    try { Wayfind.load(repository).close() }
                    catch (e: CancellationException) { throw e }
                    catch (e: IOException) { throw e }
                    catch (e: Exception) { throw IllegalArgumentException("校园线路数据无效",e) }
                }
                val calendar = async { repository.calendar() }
                launch { reads.read(ScheduleSource.Rooms) { repository.rooms() } }
                launch { reads.read(ScheduleSource.Runs) { repository.runs() } }
                val user = cn.studev.me.CampusSettings(context).state.value
                val year = calendar.await().filter { it.schedule != null }
                require(year.isEmpty() || year.any { it.schedule?.teaching == release.teaching })
                val sources = year.map { it to repository.forSemester(it) }.ifEmpty { listOf(null to repository) }
                for ((entry, source) in sources) launch {
                    // Each published clock is required. Missing class or exam facts never veto personal schedules.
                    val periods = async { source.periods() }
                    val semester = source.term()
                    require(semester.term == source.release.teaching && semester.weeks.isNotEmpty() && periods.await().isNotEmpty())
                    require(entry == null || semester.weeks.first().start == entry.start)
                    launch { reads.read(ScheduleSource.Classes) { source.classes() } }
                    launch { reads.read(ScheduleSource.ExamLinks) { source.examIndex() } }
                    launch { reads.read(ScheduleSource.Labs) { source.labIndex() } }
                    val personal = cn.studev.timetable.personal.PlanStore(context, semester.term).read().plan
                    if (klass != null) {
                        launch { reads.read(ScheduleSource.Courses) { source.schedule(klass) } }
                        launch { reads.read(ScheduleSource.Exams) { source.exams(klass) } }
                        launch { reads.read(ScheduleSource.Labs) { source.labs(klass) } }
                    }
                    if (user.labs.classes.isNotEmpty()) launch { reads.read(ScheduleSource.Labs) { source.allLabs() } }
                    if (personal.courses != null || user.timetableEdits(semester.term).added.isNotEmpty())
                        launch { reads.read(ScheduleSource.CourseLinks) { source.meetings() } }
                    if (personal.exams != null) launch { reads.read(ScheduleSource.ExamLinks) { source.allExams() } }
                }
                map.await()
            }
            // Foreground checks and WorkManager verify in parallel. Reopen only local
            // files at commit so a slow reader cannot undo a newer withdrawal.
            activation.withLock {
                val latest = open(context)
                if (!release.newerThan(latest.release)) return latest
                coroutineContext.ensureActive()
                CampusV5Files(context.filesDir).activate(Json.encodeToString(release))
            }
            WidgetRefreshWorker.refresh(context)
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

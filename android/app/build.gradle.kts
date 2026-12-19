import groovy.json.JsonSlurper
import groovy.json.JsonGenerator
import java.io.DataOutputStream
import java.net.URI
import java.security.MessageDigest
import org.gradle.api.file.ConfigurableFileCollection
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.file.FileSystemOperations
import javax.inject.Inject

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
    alias(libs.plugins.serialization)
    alias(libs.plugins.baselineprofile)
}

val product = JsonSlurper().parseText(
    providers.fileContents(rootProject.layout.projectDirectory.file("../product.json")).asText.get()
) as Map<*, *>
val androidProduct = product["android"] as Map<*, *>
val productOrigin = product["origin"] as String
val campusOrigin = product["campusOrigin"] as String
val compileSdkVersion = providers.gradleProperty("studev.compileSdk").orNull?.toInt() ?: 37
val campusMetadata = layout.projectDirectory.file(providers.gradleProperty("studev.campusManifest"))
    .orElse(rootProject.layout.projectDirectory.file("../.data/campus-release.json"))
val campusReleases = layout.projectDirectory.dir(providers.gradleProperty("studev.campusRoot"))
    .orElse(rootProject.layout.projectDirectory.dir("../public/data"))

abstract class DesignTokensTask : DefaultTask() {
    @get:InputFile abstract val navigationFile: RegularFileProperty
    @get:InputFile abstract val stringsFile: RegularFileProperty
    @get:InputFile abstract val linenFile: RegularFileProperty
    @get:InputFile abstract val tokensFile: RegularFileProperty
    @get:InputFile abstract val freeServiceAvatar: RegularFileProperty
    @get:OutputDirectory abstract val kotlinDir: DirectoryProperty
    @get:OutputDirectory abstract val resourceDir: DirectoryProperty
    @TaskAction fun generate() {
        val tokens = JsonSlurper().parse(tokensFile.get().asFile) as Map<*, *>
        val source = buildString {
            appendLine("package cn.studev.app")
            appendLine("// Generated from design/tokens.json. Do not edit.")
            appendLine("internal object Tokens {")
            fun emit(name: String, values: Map<*, *>) {
                appendLine("object $name {")
                values.forEach { (key, value) ->
                    if (value is Map<*, *>) emit(key.toString().replaceFirstChar { it.uppercase() }, value)
                    else if (value is String && value.startsWith("#")) {
                        val hex = value.drop(1)
                        val argb = if (hex.length == 8) hex.takeLast(2) + hex.take(6) else "ff$hex"
                        appendLine("val $key = androidx.compose.ui.graphics.Color(0x${argb}L)")
                    } else if (value is String) appendLine("const val $key = ${groovy.json.JsonOutput.toJson(value)}")
                    else appendLine("const val $key = $value")
                }
                appendLine("}")
            }
            tokens.filterKeys { it != "_" }.forEach { (key, value) ->
                emit(key.toString().replaceFirstChar { it.uppercase() }, value as Map<*, *>)
            }
            appendLine("}")
        }
        kotlinDir.file("cn/studev/app/Tokens.kt").get().asFile.apply {
            parentFile.mkdirs(); writeText(source)
        }
        val copy = JsonSlurper().parse(stringsFile.get().asFile) as Map<*, *>
        kotlinDir.dir("cn/studev/design").get().asFile.mkdirs()
        kotlinDir.file("cn/studev/design/Copy.kt").get().asFile.writeText(buildString {
            appendLine("package cn.studev.design")
            for (section in listOf("world", "assistant", "schedule", "importRows", "examReminders", "layers", "ordering", "planning", "sync", "taskGroups")) {
                appendLine("internal object ${section.replaceFirstChar { it.uppercase() }}Copy {")
                for ((name, value) in copy[section] as Map<*, *>) if (value is String) {
                    appendLine("const val `$name` = ${groovy.json.JsonOutput.toJson(value).replace("$", "\\$")}")
                }
                if (section in listOf("importRows", "examReminders", "layers", "planning", "sync", "taskGroups")) {
                    val entries = (copy[section] as Map<*, *>).keys.joinToString { name -> groovy.json.JsonOutput.toJson(name) + " to `$name`" }
                    appendLine("val labels = mapOf(" + entries + ")")
                }
                appendLine("}")
            }
        })
        val navigation = JsonSlurper().parse(navigationFile.get().asFile) as Map<*, *>
        kotlinDir.file("cn/studev/app/Navigation.kt").get().asFile.writeText(buildString {
            appendLine("package cn.studev.app")
            appendLine("internal data class NavEntry(val id: String, val label: String, val icon: String)")
            appendLine("internal object Navigation {")
            for ((page, groups) in navigation) {
                appendLine("val $page = listOf(")
                for (group in groups as List<*>) {
                    val rows = (group as List<*>).map { entry ->
                        require(entry is List<*> && entry.size == 3 && entry.all { it is String && it.isNotBlank() })
                        "NavEntry(" + entry.joinToString { groovy.json.JsonOutput.toJson(it) } + ")"
                    }
                    appendLine("listOf(${rows.joinToString()}),")
                }
                appendLine(")")
            }
            appendLine("val entries = listOf(${navigation.keys.joinToString()}).flatten().flatten().associateBy { it.id }")
            appendLine("}")
        })
        val linen = JsonSlurper().parse(linenFile.get().asFile) as Map<*, *>
        val colors = tokens["color"] as Map<*, *>
        for ((theme, folder) in listOf("light" to "values", "dark" to "values-night")) {
            val neutrals = (linen["color"] as Map<*, *>)[theme] as Map<*, *>
            val palette = colors[theme] as Map<*, *>
            resourceDir.file("$folder/colors.xml").get().asFile.apply {
                parentFile.mkdirs()
                writeText("<resources><color name=\"studev_paper\">${neutrals["paper"]}</color><color name=\"studev_brand\">${palette["brand"]}</color><color name=\"studev_on_brand\">${palette["onBrand"]}</color></resources>")
            }
        }
        freeServiceAvatar.get().asFile.copyTo(resourceDir.file("drawable-nodpi/hicancan_avatar.png").get().asFile, overwrite = true)
    }
}
/** The AI's contract, the same files the web and the platform read: what the model is told and the tools it may call. */
/** The shared contracts both clients read as they are: the AI's prompt and tools, and the search channels. */
abstract class WorldTask @Inject constructor(private val fs: FileSystemOperations) : DefaultTask() {
    @get:InputFiles abstract val sources: ConfigurableFileCollection
    @get:OutputDirectory abstract val assetDir: DirectoryProperty
    @TaskAction fun copy() { fs.sync { from(sources); into(assetDir.get().dir("world")) } }
}
abstract class CampusDataTask @Inject constructor(private val fs: FileSystemOperations) : DefaultTask() {
    @get:InputDirectory abstract val releases: DirectoryProperty
    @get:InputFile abstract val releaseManifest: RegularFileProperty
    @get:OutputDirectory abstract val assetDir: DirectoryProperty
    @get:Input abstract val bundleAllData: Property<Boolean>
    // The APK carries one copy of each fact. Index the byte spans in encounter order,
    // so reading a class need not materialize the rest of the university on the phone.
    private fun index(file: File, classes: (Map<*, *>) -> Collection<*> = { it["classes"] as List<*> }) {
        val source = JsonSlurper().parse(file)
        val values = (if (source is Map<*, *>) source["items"] else source) as List<*>
        val spans = mutableMapOf<String, MutableList<Int>>()
        val json = JsonGenerator.Options().disableUnicodeEscaping().build()
        file.outputStream().buffered().use { out ->
            val prefix = if (source is Map<*, *>) json.toJson(source.filterKeys { it != "items" }).dropLast(1) + ",\"items\":[" else "["
            val header = prefix.toByteArray()
            out.write(header)
            var offset = header.size
            for (item in values) {
                if (offset > header.size) { out.write(','.code); offset++ }
                val row = item as Map<*, *>
                val bytes = json.toJson(row).toByteArray()
                for (id in classes(row).distinct()) {
                    val parts = spans.getOrPut(id as String) { mutableListOf() }
                    parts.add(offset)
                    parts.add(bytes.size)
                }
                out.write(bytes)
                offset += bytes.size
            }
            out.write(']'.code)
            if (source is Map<*, *>) out.write('}'.code)
        }
        DataOutputStream(file.resolveSibling(file.nameWithoutExtension + ".rows").outputStream().buffered()).use { out ->
            spans.forEach { (id, offsets) ->
                out.writeUTF(id)
                out.writeInt(offsets.size)
                offsets.forEach(out::writeInt)
            }
            out.writeUTF("")
        }
    }
    @TaskAction fun copyPackage() {
        val metadata = JsonSlurper().parse(releaseManifest.get().asFile) as Map<*, *>
        val version = metadata["version"] as String
        fun component(key: String, group: String) = (metadata[key] as? String)?.let { value ->
            URI(value).path?.matches(Regex("/$group/v5-[A-Za-z0-9._-]+")) == true
        } == true
        check(version.matches(Regex("v5-[A-Za-z0-9._-]+")) &&
            (metadata["base"] as? String)?.let { URI(it).path } == "/data/$version" &&
            component("map_base","space") && component("knowledge_base","knowledge") &&
            component("search_base","search") && component("texts_base","texts") &&
            (metadata["search_stable_base"] == null || component("search_stable_base","search"))) {
            "Invalid or non-v5 campus release address"
        }
        val release = releases.get().asFile.resolve(version)
        check(release.resolve("space/仙林").isDirectory) { "Campus package missing. Run npm run data:pull in the repository root." }
        val mapAssets = listOf("space/仙林/entities.json","space/仙林/model.json","space/仙林/network.json",
            "space/仙林/twin/manifest.json","space/仙林/twin/twin.pack")
        check(mapAssets.all { release.resolve(it).isFile }) { "The bundled v5 campus release lacks map data." }
        val twin = release.resolve("space/仙林/twin")
        val formats = metadata["formats"] as? Map<*, *> ?: error("Missing v5 format declarations")
        fun format(path: String) = (JsonSlurper().parse(release.resolve(path)) as? Map<*, *>)?.get("format")
        check(formats["search"] == "wasm-search-bundle-v6" && format("search/manifest.json") == "wasm-search-bundle-v6" &&
            formats["wayfind"] == "wayfind-graph/2" && format("space/仙林/network.json") == "wayfind-graph/2" &&
            formats["twin"] == "njupt-twin/2" && format("space/仙林/twin/manifest.json") == "njupt-twin/2" &&
            metadata["twin"] != null) {
            "The bundled v5 release requires the current search, route graph and twin scene formats."
        }
        val pair = metadata["twin"] as Map<*, *>
        for ((section,name) in listOf("manifest" to "manifest.json", "pack" to "twin.pack")) {
            val asset = pair[section] as Map<*, *>
            val file = twin.resolve(name)
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { stream ->
                val buffer = ByteArray(65536)
                while (true) { val bytes = stream.read(buffer); if (bytes < 0) break; digest.update(buffer,0,bytes) }
            }
            check(file.length() == (asset["bytes"] as Number).toLong() &&
                digest.digest().joinToString("") { "%02x".format(it) } == asset["sha256"]) { "Campus scene file does not match its release: $name" }
        }
        fs.sync {
            from(release)
            into(assetDir.dir("data"))
            exclude { file -> file.path.startsWith("space/") && !file.isDirectory && file.path !in mapAssets }
            // The map, search indexes and a small search increment are usable
            // on first launch. Large postings and pages are fetched lazily.
            if (!bundleAllData.get()) {
                include(mapAssets)
                include("entities/information.json", "entities/agent.json")
                include("hours.json", "calendar.json", "morning-run.json", "curriculum/**", "knowledge/knowledge.json")
                include("search/manifest.json", "search/pack-000.bin", "search-base/pack-000.bin")
                if (metadata["search_stable_base"] != null) {
                    val packs = release.resolve("search").listFiles { file -> file.name.matches(Regex("pack-[0-9]+[.]bin")) }.orEmpty()
                    if (packs.sumOf { it.length() } <= 2L * 1024 * 1024) {
                        include(packs.map { "search/${it.name}" })
                    }
                }
                include("teaching/*/term.json", "teaching/*/periods.json", "teaching/*/classes.json",
                    "teaching/*/meetings.json", "rooms/index.json", "exams/*/index.json", "exams/*/exams.json",
                    "exams/*/changes.json", "labs/*/index.json", "labs/*/labs.json")
            }
        }
        val data = assetDir.dir("data").get().asFile
        val groups = mutableMapOf<String, MutableSet<String>>()
        val semesters = data.resolve("teaching").listFiles().orEmpty().filter { it.isDirectory }
        check(semesters.any { it.name == metadata["teaching"] })
        for (semester in semesters) {
            val term = JsonSlurper().parse(semester.resolve("term.json")) as Map<*, *>
            check(semester.name == term["term"] && semester.resolve("periods.json").isFile)
            if (term["observed_at"] != null) {
                check(semester.resolve("classes.json").isFile)
                index(semester.resolve("meetings.json")) { meeting ->
                    val id = (meeting["teaching_class"] as Map<*, *>)["id"] as String
                    val classes = (meeting["classes"] as List<*>).map { it as String }
                    groups.getOrPut(id) { linkedSetOf() }.addAll(classes.map { semester.name + "/" + it })
                    classes
                }
            }
            val labs = data.resolve("labs/" + semester.name)
            if (labs.isDirectory) index(labs.resolve("labs.json"))
            val exams = data.resolve("exams/" + semester.name)
            if (exams.isDirectory) {
                index(exams.resolve("exams.json"))
                index(exams.resolve("changes.json")) { row -> listOf(row["class"]) }
            }
        }
        index(data.resolve("entities/agent.json")) { groups[it["id"]].orEmpty() }
        data.resolve("release.json").writeText(groovy.json.JsonOutput.toJson(metadata.filterKeys { it != "all" && it != "core" }))
        assetDir.file("data/version.txt").get().asFile.writeText(release.name)
    }
}
abstract class VerifyNativeInputsTask : DefaultTask() {
    @get:Internal abstract val kernelDir: DirectoryProperty
    @get:InputFile abstract val twinviewPin: RegularFileProperty
    @get:InputFile abstract val wayfindPin: RegularFileProperty
    @TaskAction fun verify() {
        val kernels = kernelDir.get().asFile
        val pin = twinviewPin.get().asFile.readText().trim()
        val builtTwin = kernels.resolve("twin/REVISION")
        check(pin.matches(Regex("[0-9a-f]{40}")) && builtTwin.isFile && builtTwin.readText().trim() == pin) {
            "The Android Twinview kernels must be rebuilt at the commit in android/twinview.rev."
        }
        val wayfind = wayfindPin.get().asFile.readText().trim()
        val builtWayfind = kernels.resolve("WAYFIND_REVISION")
        check(wayfind.matches(Regex("[0-9a-f]{40}")) && builtWayfind.isFile && builtWayfind.readText().trim() == wayfind) {
            "The Android Wayfind kernels must be rebuilt at the commit in android/wayfind.rev."
        }
        val names = listOf("wasm_search", "wayfind", "docstream", "twinview").map { "${it}_native" }
        for (abi in listOf("arm64-v8a", "x86_64")) for (name in names + "studev_core") {
            val owner = if (name == "twinview_native") kernels.resolve("twin") else kernels
            check(owner.resolve("jniLibs/$abi/lib$name.so").isFile) {
                "Native kernels missing. Run kernels.ps1 and twin-kernel.ps1 from android/."
            }
        }
        val general = kernels.resolve("kotlin").walkTopDown().filter { it.extension == "kt" }.toList()
        val twin = kernels.resolve("twin/kotlin/twinview")
        val binding = twin.resolve("twinview_native.kt")
        check(general.isNotEmpty() && binding.isFile && twin.resolve("TwinSurfaceHandle.kt").isFile) {
            "Native Kotlin bindings are not ready."
        }
        for (file in general + binding) {
            val name = Regex("""(?s)private fun findLibraryName\(componentName: String\): String \{.*?return "([^"]+)"""")
                .find(file.readText())?.groupValues?.get(1)
            check(name in names && (file != binding || name == "twinview_native")) {
                "${file.name} must load one of the packaged native libraries."
            }
        }
    }
}
val linen = rootProject.file("../node_modules/@hicancan/linen-ui")
val generateDesignTokens = tasks.register<DesignTokensTask>("generateDesignTokens") {
    navigationFile.set(rootProject.layout.projectDirectory.file("../design/navigation.json"))
    stringsFile.set(rootProject.layout.projectDirectory.file("../design/strings.json"))
    linenFile.set(linen.resolve("tokens/values.json"))
    tokensFile.set(rootProject.layout.projectDirectory.file("../design/tokens.json"))
    freeServiceAvatar.set(rootProject.layout.projectDirectory.file("../web/public/assets/hicancan-avatar.png"))
    kotlinDir.set(layout.buildDirectory.dir("generated/design/kotlin"))
    resourceDir.set(layout.buildDirectory.dir("generated/design/res"))
}
val packageCampusData = tasks.register<CampusDataTask>("packageCampusData") {
    bundleAllData.set(providers.gradleProperty("studev.bundleAllData").map(String::toBoolean).orElse(false))
    releases.set(campusReleases)
    releaseManifest.set(campusMetadata)
    assetDir.set(layout.buildDirectory.dir("generated/campus/assets"))
}
val packageWorld = tasks.register<WorldTask>("packageWorld") {
    sources.from(listOf("server/contract/tools.json", "server/contract/assistant.json", "server/contract/password.json", "design/tool-menu.json", "design/channels.json")
        .map { rootProject.layout.projectDirectory.file("../$it") })
    assetDir.set(layout.buildDirectory.dir("generated/world/assets"))
}
val packageAcademicTestFixtures = tasks.register<Sync>("packageAcademicTestFixtures") {
    inputs.file(campusMetadata)
    // Read through providers.fileContents so a reused configuration cache follows a newly pulled snapshot
    // instead of copying from the release it was configured with.
    from(providers.fileContents(campusMetadata).asText.zip(campusReleases) { text, releases ->
        val metadata = JsonSlurper().parseText(text) as Map<*, *>
        releases.dir(metadata["version"].toString())
    }) {
        include("**/teaching/*/classes/B240402.json", "**/exams/*/classes/*.json")
        include("calendar.json", "knowledge/knowledge.json", "curriculum/courses.json", "entities/information.json")
        include("knowledge/materials/batch-2/B0300053S/数据结构第5章-树课件.md")
    }
    from(campusMetadata) { rename { "release.json" } }
    from(rootProject.file("../node_modules/.cache/parity/navigation.json"))
    into(layout.buildDirectory.dir("generated/academic-test/data"))
}
val verifyNativeInputs = tasks.register<VerifyNativeInputsTask>("verifyNativeInputs") {
    kernelDir.set(rootProject.layout.projectDirectory.dir("kernels"))
    twinviewPin.set(rootProject.layout.projectDirectory.file("twinview.rev"))
    wayfindPin.set(rootProject.layout.projectDirectory.file("wayfind.rev"))
}
tasks.named("preBuild") { dependsOn(verifyNativeInputs) }
tasks.matching { it.name in setOf("mergeDebugAndroidTestAssets", "lintAnalyzeDebugAndroidTest", "generateDebugAndroidTestLintModel") }
    .configureEach { dependsOn(packageAcademicTestFixtures) }
tasks.matching { it.name.contains("UnitTest") && it.name.contains("JavaRes") }.configureEach { dependsOn(packageCampusData, packageAcademicTestFixtures) }
androidComponents.onVariants { variant ->
    variant.sources.kotlin?.addGeneratedSourceDirectory(generateDesignTokens, DesignTokensTask::kotlinDir)
    variant.sources.res?.addGeneratedSourceDirectory(generateDesignTokens, DesignTokensTask::resourceDir)
    variant.sources.assets?.addGeneratedSourceDirectory(packageCampusData, CampusDataTask::assetDir)
    variant.sources.assets?.addGeneratedSourceDirectory(packageWorld, WorldTask::assetDir)
}

android {
    namespace = androidProduct["applicationId"] as String
    compileSdk {
        version = release(compileSdkVersion) { minorApiLevel = 0 }
    }
    buildToolsVersion = "36.1.0"

    defaultConfig {
        applicationId = androidProduct["applicationId"] as String
        minSdk = (androidProduct["minSdk"] as Number).toInt()
        targetSdk = 36
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // Production distribution is arm64 only. Debug keeps x86_64 so the
        // emulator remains a first-class development target.
        ndk { abiFilters += listOf("arm64-v8a") }
        buildConfigField("String", "SITE_ORIGIN", "\"$productOrigin\"")
        val forms = product["forms"] as Map<*, *>
        for ((kind, field) in listOf("place" to "FORM_PLACE", "data" to "FORM_DATA")) buildConfigField("String", field, "\"${checkNotNull(forms[kind]) { "product.json forms.$kind" }}\"")
        buildConfigField("String", "APP_FILING", "\"${(product["filings"] as Map<*, *>)["app"]}\"")
        buildConfigField("String", "CAMPUS_TIME_ZONE", "\"${product["timeZone"]}\"")
        // Which campus is shown first and where its map opens are ours to choose; where they are is the data's.
        val campus = product["campus"] as Map<*, *>
        buildConfigField("String", "DEFAULT_CAMPUS", "\"${campus["id"]}\"")
        buildConfigField("String", "CAMPUS_OPENS", "\"${checkNotNull(campus["opens"]) { "product.json campus.opens" }}\"")
        versionCode = (androidProduct["versionCode"] as Number).toInt()
        versionName = product["version"] as String
        manifestPlaceholders["siteHost"] = URI(productOrigin).host
    }

    signingConfigs {
        create("release") {
            // Signing material stays outside the repository; debug retains Android's default.
            storeFile = providers.gradleProperty("studev.keystore").orNull?.let(::file)
            keyAlias = providers.gradleProperty("studev.keyAlias").orNull
            storePassword = providers.gradleProperty("studev.storePassword").orNull
            keyPassword = providers.gradleProperty("studev.storePassword").orNull
        }
    }

    buildTypes {
        debug {
            val preview = URI(providers.gradleProperty("studev.worldPreviewOrigin").getOrElse(productOrigin))
            require(preview.host != null && preview.userInfo == null && preview.rawQuery == null && preview.fragment == null &&
                preview.rawPath.orEmpty() in setOf("", "/") && (preview.scheme == "https" ||
                (preview.scheme == "http" && preview.host in setOf("localhost", "127.0.0.1")))) {
                "The world preview must be an HTTPS origin or an explicit loopback origin."
            }
            val origin = preview.toASCIIString().trimEnd('/')
            val query = providers.gradleProperty("studev.worldPreviewQuery").getOrElse("")
            require(!query.contains('#')) { "The preview query cannot contain a fragment." }
            buildConfigField("String", "WORLD_ORIGIN", groovy.json.JsonOutput.toJson(origin))
            buildConfigField("String", "WORLD_URL", groovy.json.JsonOutput.toJson(origin + "/world/?embed=app" + if (query.isEmpty()) "" else "&$query"))
            applicationIdSuffix = ".debug"
            ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
            buildConfigField("String", "DATA_HOST", "\"${providers.gradleProperty("studev.dataHost").getOrElse(campusOrigin).trimEnd('/')}\"")
            buildConfigField("String", "PLATFORM_HOST", "\"${providers.gradleProperty("studev.platformHost").getOrElse(productOrigin).trimEnd('/')}\"")
        }
        release {
            buildConfigField("String", "WORLD_ORIGIN", groovy.json.JsonOutput.toJson(productOrigin.trimEnd('/')))
            buildConfigField("String", "WORLD_URL", groovy.json.JsonOutput.toJson(productOrigin.trimEnd('/') + "/world/?embed=app"))
            buildConfigField("String", "DATA_HOST", "\"$campusOrigin\"")
            buildConfigField("String", "PLATFORM_HOST", "\"$productOrigin\"")
            isMinifyEnabled = true
            isShrinkResources = true
            // Official cloud builds have no signing material. The protected signer receives only this aligned, unsigned APK.
            signingConfig = when {
                providers.gradleProperty("studev.unsignedRelease").orNull == "true" -> null
                providers.gradleProperty("studev.keystore").isPresent -> signingConfigs.getByName("release")
                else -> signingConfigs.getByName("debug")
            }
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    // Target 36 is the product contract; dependency upgrades are reviewed separately.
    lint { disable += setOf("OldTargetApi", "GradleDependency", "NewerVersionAvailable") }
    buildFeatures { compose = true; buildConfig = true }
    ndkVersion = "28.2.13676358"
    androidResources { noCompress += "pack" }
    sourceSets {
        getByName("main") {
            kotlin.directories.add(linen.resolve("android/ui/src/main/kotlin").absolutePath)
            kotlin.directories.add(linen.resolve("dist/android").absolutePath)
            // Only the generated campus and world assets belong in the app.
            assets.directories.clear()
            for (root in listOf("kernels","kernels/twin")) {
                kotlin.directories.add(rootProject.file("$root/kotlin").absolutePath)
                jniLibs.directories.add(rootProject.file("$root/jniLibs").absolutePath)
            }
        }
        getByName("test").resources.directories.add(layout.buildDirectory.dir("generated/campus/assets").get().asFile.absolutePath)
        getByName("test").resources.directories.add(layout.buildDirectory.dir("generated/academic-test").get().asFile.absolutePath)
        getByName("androidTest").assets.directories.add(layout.buildDirectory.dir("generated/academic-test").get().asFile.absolutePath)
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

dependencies {
    implementation(libs.androidx.webkit)
    implementation(libs.androidx.core)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.androidx.viewmodel.compose)
    implementation(libs.serialization.json)
    implementation(libs.navigation.compose)
    implementation(libs.datastore.preferences)
    implementation(libs.material.icons)
    implementation(libs.jna) { artifact { type = "aar" } }
    implementation(libs.work.runtime)
    implementation(libs.glance.appwidget)
    implementation(libs.glance.material3)
    implementation(libs.profileinstaller)
    baselineProfile(project(":baselineprofile"))
    testImplementation(libs.junit)
    testImplementation(libs.jna)
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.junit)
    debugImplementation(libs.compose.ui.tooling)
}


// Host JVM tests call the same Rust library as the APK, built for the host ABI.
tasks.withType<Test>().configureEach {
    systemProperty("jna.library.path", rootProject.file("../core/target/release").absolutePath)
}

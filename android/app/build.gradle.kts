import groovy.json.JsonSlurper
import java.net.URI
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
val twinSmokeScene = providers.gradleProperty("studev.twinSmokeScene")
val twinSmokeCamera = providers.gradleProperty("studev.twinSmokeCamera")
val twinSmokeEnabled = twinSmokeScene.isPresent
check(twinSmokeEnabled == twinSmokeCamera.isPresent) { "Set both studev.twinSmokeScene and studev.twinSmokeCamera." }

abstract class DesignTokensTask : DefaultTask() {
    @get:InputFile abstract val tokensFile: RegularFileProperty
    @get:InputFile abstract val freeServiceAvatar: RegularFileProperty
    @get:OutputDirectory abstract val kotlinDir: DirectoryProperty
    @get:OutputDirectory abstract val resourceDir: DirectoryProperty
    @TaskAction fun generate() {
        val tokens = JsonSlurper().parse(tokensFile.get().asFile) as Map<*, *>
        val source = buildString {
            appendLine("package top.hicancan.studev.app")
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
        kotlinDir.file("top/hicancan/studev/app/Tokens.kt").get().asFile.apply {
            parentFile.mkdirs(); writeText(source)
        }
        val colors = tokens["color"] as Map<*, *>
        for ((theme, folder) in listOf("light" to "values", "dark" to "values-night")) {
            val palette = colors[theme] as Map<*, *>
            resourceDir.file("$folder/colors.xml").get().asFile.apply {
                parentFile.mkdirs()
                writeText("<resources><color name=\"studev_paper\">${palette["paper"]}</color><color name=\"studev_brand\">${palette["brand"]}</color><color name=\"studev_on_brand\">${palette["onBrand"]}</color></resources>")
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
    @TaskAction fun copyPackage() {
        val metadata = JsonSlurper().parse(releaseManifest.get().asFile) as Map<*, *>
        val version = metadata["version"] as String
        check(version.matches(Regex("[A-Za-z0-9._-]+"))) { "Invalid campus release version" }
        val release = releases.get().asFile.resolve(version)
        check(release.resolve("space/仙林").isDirectory) { "Campus package missing. Run npm run data:pull in the repository root." }
        fs.sync {
            from(release)
            into(assetDir.dir("data"))
            // The map, search indexes and a small search increment are usable
            // on first launch. Large postings and pages are fetched lazily.
            if (!bundleAllData.get()) {
                include("space/**")
                include("entities/**")
                include("hours.json", "calendar.json", "morning-run.json", "curriculum/**", "knowledge/knowledge.json")
                include("search/manifest.json", "search/pack-000.bin", "search-base/pack-000.bin")
                if (metadata["search_stable_base"] != null) {
                    val packs = release.resolve("search").listFiles { file -> file.name.matches(Regex("pack-[0-9]+[.]bin")) }.orEmpty()
                    if (packs.sumOf { it.length() } <= 2L * 1024 * 1024) {
                        include(packs.map { "search/${it.name}" })
                    }
                }
                include("teaching/${metadata["teaching"]}/term.json", "teaching/${metadata["teaching"]}/periods.json",
                    "teaching/${metadata["teaching"]}/classes.json", "teaching/${metadata["teaching"]}/meetings.json", "rooms/index.json")
                include("teaching/${metadata["teaching"]}/classes/B240402.json")
                metadata["exams"]?.let { include("exams/$it/index.json") }
                metadata["exams"]?.let { include("exams/$it/classes/B240402.json") }
                metadata["labs"]?.let { include("labs/$it/index.json") }
                metadata["labs"]?.let { include("labs/$it/classes/B240402.json") }
            }
        }
        releaseManifest.get().asFile.copyTo(assetDir.file("data/release.json").get().asFile, overwrite = true)
        assetDir.file("data/version.txt").get().asFile.writeText(release.name)
    }
}
abstract class VerifyMapInputsTask : DefaultTask() {
    @get:Internal abstract val mapDir: DirectoryProperty
    @get:Internal abstract val kernelDir: DirectoryProperty
    @TaskAction fun verify() {
        val map = mapDir.get().asFile
        check(map.resolve("fonts").isDirectory && map.resolve("sprites").isDirectory) {
            "Map assets missing. Run node design/map/generate.mjs in the repository root."
        }
        val kernels = kernelDir.get().asFile
        for (abi in listOf("arm64-v8a", "x86_64")) for (kernel in listOf("wasm_search", "wayfind", "docstream")) {
            check(kernels.resolve("jniLibs/$abi/lib${kernel}_native.so").isFile) {
                "Native kernels missing. Run pwsh ./kernels.ps1 from android/."
            }
        }
        check(kernels.resolve("kotlin").walkTopDown().any { it.extension == "kt" }) {
            "Generated kernel bindings missing. Run pwsh ./kernels.ps1 from android/."
        }
        // A binding loads its library by name: one asking for a library the app does not carry crashes when first used.
        val shipped = listOf("wasm_search", "wayfind", "docstream").map { "${it}_native" }.toSet()
        kernels.resolve("kotlin").walkTopDown().filter { it.extension == "kt" }.forEach { binding ->
            val name = Regex("""(?s)private fun findLibraryName\(componentName: String\): String \{.*?return "([^"]+)"""").find(binding.readText())?.groupValues?.get(1)
                ?: error("${binding.name} names no library to load; the binding generator changed. Read it before building.")
            check(name in shipped) { "${binding.name} loads lib$name.so, which the app does not carry ($shipped). Run pwsh ./kernels.ps1 from android/." }
        }
    }
}
abstract class VerifyTwinSmokeInputs : DefaultTask() {
    @get:Internal abstract val kernelDir: DirectoryProperty
    @get:InputDirectory abstract val sceneDir: DirectoryProperty
    @get:InputFile abstract val camera: RegularFileProperty
    @TaskAction fun verify() {
        val scene = sceneDir.get().asFile
        val metadata = JsonSlurper().parse(scene.resolve("manifest.json")) as Map<*, *>
        check(metadata["format"] == "njupt-twin/2" && metadata["pack"] == "twin.pack" && scene.resolve("twin.pack").isFile) {
            "The Android smoke fixture requires a compiled twin v2 pair."
        }
        val kernels = kernelDir.get().asFile
        val name = "twinview_native"
        for (abi in listOf("arm64-v8a", "x86_64")) {
            check(kernels.resolve("jniLibs/$abi").listFiles { file -> file.extension == "so" }
                ?.map { it.name }?.toSet() == setOf("lib$name.so")) {
                "Expected only lib$name.so for $abi; run pwsh ./twin-kernel.ps1 from android/."
            }
        }
        val binding = kernels.resolve("kotlin/twinview/twinview_native.kt")
        val bridge = kernels.resolve("kotlin/twinview/TwinSurfaceHandle.kt")
        check(binding.isFile && bridge.isFile && binding.readText().contains("return \"$name\"")) {
            "The generated Kotlin binding must load lib$name.so and include the Surface bridge."
        }
    }
}
val generateDesignTokens = tasks.register<DesignTokensTask>("generateDesignTokens") {
    tokensFile.set(rootProject.layout.projectDirectory.file("../design/tokens.json"))
    freeServiceAvatar.set(rootProject.layout.projectDirectory.file("../public/assets/hicancan-avatar.png"))
    kotlinDir.set(layout.buildDirectory.dir("generated/design/kotlin"))
    resourceDir.set(layout.buildDirectory.dir("generated/design/res"))
}
val packageCampusData = tasks.register<CampusDataTask>("packageCampusData") {
    bundleAllData.set(providers.gradleProperty("studev.bundleAllData").map(String::toBoolean).orElse(false))
    releases.set(rootProject.layout.projectDirectory.dir("../public/data"))
    releaseManifest.set(rootProject.layout.projectDirectory.file("../src/data/campus-release.json"))
    assetDir.set(layout.buildDirectory.dir("generated/campus/assets"))
}
val packageWorld = tasks.register<WorldTask>("packageWorld") {
    sources.from(listOf("tools.json", "assistant.json", "tool-menu.json", "channels.json").map { rootProject.layout.projectDirectory.file("../src/campus/world/$it") })
    assetDir.set(layout.buildDirectory.dir("generated/world/assets"))
}
val packageAcademicTestFixtures = tasks.register<Sync>("packageAcademicTestFixtures") {
    val manifest = rootProject.layout.projectDirectory.file("../src/data/campus-release.json")
    inputs.file(manifest)
    // Read through providers.fileContents so a reused configuration cache follows a newly pulled snapshot
    // instead of copying from the release it was configured with.
    val releases = rootProject.file("../public/data")
    from(providers.fileContents(manifest).asText.map { text ->
        val metadata = JsonSlurper().parseText(text) as Map<*, *>
        releases.resolve(metadata["version"].toString())
    }) {
        include("**/teaching/*/classes/B240402.json", "**/exams/*/classes/*.json")
        include("knowledge/knowledge.json", "curriculum/courses.json", "entities/information.json")
        include("knowledge/materials/batch-2/B0300053S/数据结构第5章-树课件.md")
    }
    from(manifest) { rename { "release.json" } }
    into(layout.buildDirectory.dir("generated/academic-test/data"))
}
val verifyMapInputs = tasks.register<VerifyMapInputsTask>("verifyMapInputs") {
    mapDir.set(layout.projectDirectory.dir("src/main/assets/map"))
    kernelDir.set(rootProject.layout.projectDirectory.dir("kernels"))
}
tasks.named("preBuild") { dependsOn(verifyMapInputs) }
tasks.matching { it.name in setOf("mergeDebugAndroidTestAssets", "lintAnalyzeDebugAndroidTest", "generateDebugAndroidTestLintModel") }
    .configureEach { dependsOn(packageAcademicTestFixtures) }
tasks.matching { it.name.contains("UnitTest") && it.name.contains("JavaRes") }.configureEach { dependsOn(packageCampusData, packageAcademicTestFixtures) }
val packageTwinSmoke = if (twinSmokeEnabled) {
    val verifyTwin = tasks.register<VerifyTwinSmokeInputs>("verifyTwinSmokeInputs") {
        kernelDir.set(rootProject.layout.projectDirectory.dir("kernels/twin"))
        sceneDir.set(file(twinSmokeScene.get()))
        camera.set(file(twinSmokeCamera.get()))
    }
    tasks.matching { it.name == "preDebugBuild" }.configureEach { dependsOn(verifyTwin) }
    tasks.register<Sync>("packageTwinSmoke") {
        dependsOn(verifyTwin)
        from(file(twinSmokeScene.get())) { include("manifest.json", "twin.pack") }
        from(file(twinSmokeCamera.get())) { rename { "camera.json" } }
        into(layout.buildDirectory.dir("generated/twinSmoke/assets/twin-smoke"))
    }
} else null
androidComponents.onVariants { variant ->
    variant.sources.kotlin?.addGeneratedSourceDirectory(generateDesignTokens, DesignTokensTask::kotlinDir)
    variant.sources.res?.addGeneratedSourceDirectory(generateDesignTokens, DesignTokensTask::resourceDir)
    variant.sources.assets?.addGeneratedSourceDirectory(packageCampusData, CampusDataTask::assetDir)
    variant.sources.assets?.addGeneratedSourceDirectory(packageWorld, WorldTask::assetDir)
}

android {
    namespace = "top.hicancan.studev"
    compileSdk {
        version = release(compileSdkVersion) { minorApiLevel = 0 }
    }
    buildToolsVersion = "36.1.0"

    defaultConfig {
        applicationId = "top.hicancan.studev"
        minSdk = (androidProduct["minSdk"] as Number).toInt()
        targetSdk = 36
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // Production distribution is arm64 only. Debug keeps x86_64 so the
        // emulator remains a first-class development target.
        ndk { abiFilters += listOf("arm64-v8a") }
        buildConfigField("String", "SITE_ORIGIN", "\"$productOrigin\"")
        val forms = product["forms"] as Map<*, *>
        for ((kind, field) in listOf("feedback" to "FORM_FEEDBACK", "place" to "FORM_PLACE", "data" to "FORM_DATA")) buildConfigField("String", field, "\"${checkNotNull(forms[kind]) { "product.json forms.$kind" }}\"")
        buildConfigField("String", "APP_FILING", "\"${(product["filings"] as Map<*, *>)["app"]}\"")
        buildConfigField("String", "CAMPUS_TIME_ZONE", "\"${product["timeZone"]}\"")
        // Which campus is shown first and where its map opens are ours to choose; where they are is the data's.
        val campus = product["campus"] as Map<*, *>
        buildConfigField("String", "DEFAULT_CAMPUS", "\"${campus["id"]}\"")
        buildConfigField("String", "CAMPUS_OPENS", "\"${checkNotNull(campus["opens"]) { "product.json campus.opens" }}\"")
        versionCode = (androidProduct["versionCode"] as Number).toInt()
        versionName = androidProduct["versionName"] as String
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
            applicationIdSuffix = ".debug"
            ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
            buildConfigField("String", "DATA_HOST", "\"${providers.gradleProperty("studev.dataHost").getOrElse(campusOrigin).trimEnd('/')}\"")
            buildConfigField("String", "PLATFORM_HOST", "\"${providers.gradleProperty("studev.platformHost").getOrElse(productOrigin).trimEnd('/')}\"")
        }
        release {
            buildConfigField("String", "DATA_HOST", "\"$campusOrigin\"")
            buildConfigField("String", "PLATFORM_HOST", "\"$productOrigin\"")
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfig = if (providers.gradleProperty("studev.keystore").isPresent) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    // Target 36 is the product contract; dependency upgrades are reviewed separately.
    lint { disable += setOf("OldTargetApi", "GradleDependency", "NewerVersionAvailable") }
    buildFeatures { compose = true; buildConfig = true }
    ndkVersion = "28.2.13676358"
    externalNativeBuild { cmake { path = file("src/main/cpp/CMakeLists.txt"); version = "3.22.1" } }
    androidResources {
        noCompress += "pmtiles"
        if (twinSmokeEnabled) noCompress += "pack"
    }
    sourceSets {
        getByName("main") {
            kotlin.directories.add(rootProject.file("kernels/kotlin").absolutePath)
            jniLibs.directories.add(rootProject.file("kernels/jniLibs").absolutePath)
        }
        if (twinSmokeEnabled) {
            getByName("debug") {
                manifest.srcFile("src/twinSmoke/AndroidManifest.xml")
                kotlin.directories.add(file("src/twinSmoke/java").absolutePath)
                kotlin.directories.add(rootProject.file("kernels/twin/kotlin").absolutePath)
                jniLibs.directories.add(rootProject.file("kernels/twin/jniLibs").absolutePath)
                assets.directories.add(layout.buildDirectory.dir("generated/twinSmoke/assets").get().asFile.absolutePath)
            }
            tasks.matching { it.name == "mergeDebugAssets" }.configureEach { dependsOn(packageTwinSmoke!!) }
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
    implementation(libs.androidx.core)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.maplibre)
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
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.junit)
    debugImplementation(libs.compose.ui.tooling)
}

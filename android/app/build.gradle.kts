import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The site the app opens. Override with -PjannaOrigin=https://... for a test server.
val jannaOrigin: String = (project.findProperty("jannaOrigin") as String?) ?: "https://app.jannawebsite.online"

// Release signing: ~/.janna-android/keystore.properties (never committed; see
// android/README.md). android/keystore.properties overrides it if present.
val keystoreProps = Properties().apply {
    val local = rootProject.file("keystore.properties")
    val home = File(System.getProperty("user.home"), ".janna-android/keystore.properties")
    val f = if (local.exists()) local else home
    if (f.exists()) f.inputStream().use { load(it) }
}

// Every build gets a higher versionCode (minutes since 2026-01-01), so a new
// APK always installs over the old one without anyone remembering to bump it.
val buildMinutes = ((System.currentTimeMillis() - 1767225600000L) / 60000L).toInt()

android {
    namespace = "online.jannawebsite.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "online.jannawebsite.app"
        minSdk = 26
        targetSdk = 34 // 35 would force edge-to-edge drawing under the status bar on newer phones
        versionCode = buildMinutes
        versionName = "1." + buildMinutes
        buildConfigField("String", "ORIGIN", "\"$jannaOrigin\"")
        manifestPlaceholders["jannaHost"] = jannaOrigin.substringAfter("://").substringBefore("/").substringBefore(":")
        // Plain http only to the app's own 127.0.0.1 video server, plus a local
        // test server when built with -PjannaOrigin=http://10.0.2.2:8099.
        manifestPlaceholders["netConfig"] = if (jannaOrigin.startsWith("http://")) "network_security_test" else "network_security"
    }

    signingConfigs {
        create("release") {
            if (keystoreProps.isNotEmpty()) {
                storeFile = file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (keystoreProps.isNotEmpty()) signingConfig = signingConfigs.getByName("release")
        }
    }

    buildFeatures { buildConfig = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.work:work-runtime-ktx:2.9.1")
    implementation("androidx.core:core-ktx:1.13.1")
}

// Also copy the signed APK to android/release/MoyDisk.apk. It is committed, so a
// deploy serves it at /app.apk (server/src/routes/app.ts).
tasks.register<Copy>("dist") {
    dependsOn("assembleRelease")
    from(layout.buildDirectory.file("outputs/apk/release/app-release.apk"))
    into(rootProject.layout.projectDirectory.dir("release"))
    rename { "MoyDisk.apk" }
    // …and its version, served at /app.version so the installed app knows when
    // to offer «Обновить приложение».
    val versionFile = rootProject.layout.projectDirectory.file("release/version.json").asFile
    val code = buildMinutes
    doLast {
        versionFile.writeText("{\"versionCode\": $code, \"versionName\": \"1.$code\"}\n")
    }
}

import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

val localProps = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) {
        file.inputStream().use { load(it) }
    }
}

fun resolveBuildProp(name: String, fallback: String = ""): String {
    val prop = (project.findProperty(name) as String?)?.trim()
    if (!prop.isNullOrEmpty()) return prop
    val env = System.getenv(name)?.trim()
    if (!env.isNullOrEmpty()) return env
    val local = localProps.getProperty(name)?.trim()
    if (!local.isNullOrEmpty()) return local
    return fallback
}

fun escapeBuildConfig(raw: String): String =
    raw.replace("\\", "\\\\").replace("\"", "\\\"")

val appVersionName = resolveBuildProp("GRINCHTV_VERSION", "1.0.0").removePrefix("v")
val computedVersionCode = resolveBuildProp("GRINCHTV_VERSION_CODE", "").toIntOrNull()
    ?: run {
        val parts = appVersionName.split(".").mapNotNull { it.filter(Char::isDigit).toIntOrNull() }
        val major = parts.getOrElse(0) { 1 }.coerceIn(0, 99)
        val minor = parts.getOrElse(1) { 0 }.coerceIn(0, 99)
        val patch = parts.getOrElse(2) { 0 }.coerceIn(0, 99)
        val build = parts.getOrElse(3) { 0 }.coerceIn(0, 99)
        (major * 1_000_000 + minor * 10_000 + patch * 100 + build).coerceAtLeast(1)
    }

android {
    namespace = "fr.grinchtv.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "fr.grinchtv.app"
        minSdk = 23
        targetSdk = 34
        versionCode = computedVersionCode
        versionName = appVersionName

        buildConfigField("String", "TMDB_API_KEY", "\"${escapeBuildConfig(resolveBuildProp("TMDB_API_KEY"))}\"")
        buildConfigField("String", "BLINKFLUX_API_KEY", "\"${escapeBuildConfig(resolveBuildProp("BLINKFLUX_API_KEY", "ff_5ae9661d6220e612a00645cb2889d6da5231504cbb68cc32214030b1a783e8e3"))}\"")
        buildConfigField("String", "DISCORD_WEBHOOK_URL", "\"${escapeBuildConfig(resolveBuildProp("DISCORD_WEBHOOK_URL"))}\"")
        buildConfigField("String", "FIREBASE_API_KEY", "\"${escapeBuildConfig(resolveBuildProp("FIREBASE_API_KEY", "AIzaSyBNvAKOGKrP1yLktfcZ2IemUa3r8tFoD20"))}\"")
        buildConfigField("String", "FIREBASE_PROJECT_ID", "\"${escapeBuildConfig(resolveBuildProp("FIREBASE_PROJECT_ID", "gen-lang-client-0432152953"))}\"")
        buildConfigField("String", "FIREBASE_DB_ID", "\"${escapeBuildConfig(resolveBuildProp("FIREBASE_DB_ID", "ai-studio-grinchtv-1b3d06ab-2c49-4111-987e-bc268ea14344"))}\"")
        buildConfigField("String", "GITHUB_OWNER", "\"donovanbrtntv-beep\"")
        buildConfigField("String", "GITHUB_REPO", "\"GrinchTV-APP-v2\"")

        vectorDrawables {
            useSupportLibrary = true
        }
    }

    val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
    val keystorePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
    val keyAliasEnv = System.getenv("ANDROID_KEY_ALIAS")
    val keyPasswordEnv = System.getenv("ANDROID_KEY_PASSWORD")
    val hasReleaseSigning = !keystorePath.isNullOrBlank() &&
        !keystorePassword.isNullOrBlank() &&
        !keyAliasEnv.isNullOrBlank() &&
        !keyPasswordEnv.isNullOrBlank() &&
        file(keystorePath).exists()

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(keystorePath!!)
                storePassword = keystorePassword
                this.keyAlias = keyAliasEnv
                this.keyPassword = keyPasswordEnv
            }
        }
        val persistentKeystore = rootProject.file("debug.keystore")
        if (persistentKeystore.exists()) {
            create("persistentSigning") {
                storeFile = persistentKeystore
                storeType = "PKCS12"
                storePassword = "android"
                this.keyAlias = "androiddebugkey"
                this.keyPassword = "android"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfig = when {
                hasReleaseSigning -> signingConfigs.getByName("release")
                signingConfigs.findByName("persistentSigning") != null ->
                    signingConfigs.getByName("persistentSigning")
                else -> signingConfigs.getByName("debug")
            }
        }
        debug {
            applicationIdSuffix = ".debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
        compose = true
    }

    androidResources {
        noCompress += listOf("mp3", "woff2", "png", "jpg", "webp", "m3u")
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }

    lint {
        abortOnError = false
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-compose:1.9.2")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.6")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.6")

    val composeBom = platform("androidx.compose:compose-bom:2024.09.02")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")

    // Native hardware-accelerated Live TV / HLS video player (Media3 ExoPlayer)
    val media3Version = "1.4.1"
    implementation("androidx.media3:media3-exoplayer:$media3Version")
    implementation("androidx.media3:media3-exoplayer-hls:$media3Version")
    implementation("androidx.media3:media3-ui:$media3Version")
    implementation("androidx.media3:media3-datasource-okhttp:$media3Version")

    // Fast native image loading & caching
    implementation("io.coil-kt:coil-compose:2.7.0")

    // Networking, JSON, Coroutines
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}

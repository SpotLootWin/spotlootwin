plugins {
    // Kotlin is built into the Android plugin from version 9; the Compose plugin also sets the Kotlin version.
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "io.github.spotlootwin.phone"
    compileSdk = 37

    defaultConfig {
        applicationId = "io.github.spotlootwin"
        minSdk = 26
        targetSdk = 36
        versionCode = 7
        versionName = "0.5.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    // One fixed key for test builds, kept as repository secrets (ANDROID_TEST_KEYSTORE, base64, and
    // ANDROID_TEST_KEYSTORE_PASSWORD) and handed in by the workflow. With it every test build installs over the last,
    // and Google sign-in, which checks the key's SHA-1, can match it. Without it (a fork, a local build) Android's
    // random debug key is used, as before.
    val testKey = System.getenv("SLW_KEYSTORE")?.let { rootProject.file(it) }?.takeIf { it.isFile }
    signingConfigs {
        if (testKey != null) create("test") {
            storeFile = testKey
            storePassword = System.getenv("SLW_KEYSTORE_PASSWORD")
            keyAlias = "test"
            keyPassword = System.getenv("SLW_KEYSTORE_PASSWORD")
        }
    }

    buildTypes {
        debug { if (testKey != null) signingConfig = signingConfigs.getByName("test") }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName(if (testKey != null) "test" else "debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { compose = true }
}

dependencies {
    implementation(project(":core"))
    implementation(platform("androidx.compose:compose-bom:2026.08.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("com.google.android.gms:play-services-auth:21.6.0")
    // Cover art on the cards (fetched straight from the stores' image servers, cached on the phone).
    implementation("io.coil-kt.coil3:coil-compose:3.6.0")
    implementation("io.coil-kt.coil3:coil-network-okhttp:3.6.0")
    // The autopilot test on an emulator (stand-in store pages in the real browser part).
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test.uiautomator:uiautomator:2.3.0")
}

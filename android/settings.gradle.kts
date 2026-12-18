// SpotLootWin for Android. Two modules:
//  - core: plain Kotlin, no Android. The feed, new-game alerts and the shared account file (sync format and merge).
//    Builds and tests anywhere with a JDK: ./gradlew -PcoreOnly :core:test
//  - app: the Android app (needs the Android SDK; GitHub Actions builds it).
pluginManagement {
    repositories {
        google { content { includeGroupByRegex("(androidx|com\\.android|com\\.google)(\\..*)?") } }
        mavenCentral()
        gradlePluginPortal()
    }
    // Versions in one place, resolved only by the modules that use them.
    plugins {
        id("com.android.application") version "9.5.0"
        id("org.jetbrains.kotlin.jvm") version "2.4.21"
        id("org.jetbrains.kotlin.plugin.serialization") version "2.4.21"
        id("org.jetbrains.kotlin.plugin.compose") version "2.4.21"
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google { content { includeGroupByRegex("(androidx|com\\.android|com\\.google)(\\..*)?") } }
        mavenCentral()
    }
}
rootProject.name = "spotlootwin-android"
include(":core")
if (!providers.gradleProperty("coreOnly").isPresent) include(":app")

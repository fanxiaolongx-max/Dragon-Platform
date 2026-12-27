plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

android {
    namespace = "com.example.newapp"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.example.newapp"
        minSdk = 24
        targetSdk = 35
        val runNumber = System.getenv("GITHUB_RUN_NUMBER")
        val packageJsonFile = file("../../package.json")
        val pkgVersion = if (packageJsonFile.exists()) {
            try {
                val match = Regex("\"version\"\\s*:\\s*\"([^\"]+)\"").find(packageJsonFile.readText())
                match?.groupValues?.get(1)
            } catch (_: Exception) { null }
        } else null

        val releaseVersion = System.getenv("APP_VERSION_NAME") ?: (pkgVersion ?: "0.0.0-dev")
        versionName = releaseVersion
        versionCode = System.getenv("APP_VERSION_CODE")?.toIntOrNull() ?: (runNumber?.toIntOrNull() ?: 4)

        // Only APKs signed with the permanent release key can replace each other, so only they offer in-app updates.
        buildConfigField("boolean", "IN_APP_UPDATE", (System.getenv("ANDROID_KEYSTORE_PATH")?.let { file(it).exists() } ?: false).toString())

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        create("release") {
            val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (keystorePath != null && file(keystorePath).exists()) {
                storeFile = file(keystorePath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD") ?: ""
                keyAlias = System.getenv("ANDROID_KEY_ALIAS") ?: ""
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD") ?: ""
            } else {
                val fallbackStore = file(System.getProperty("user.home") + "/.android/debug.keystore")
                if (!fallbackStore.exists()) {
                    fallbackStore.parentFile.mkdirs()
                    try {
                        ProcessBuilder(
                            "keytool", "-genkey", "-v",
                            "-keystore", fallbackStore.absolutePath,
                            "-storepass", "android",
                            "-alias", "androiddebugkey",
                            "-keypass", "android",
                            "-keyalg", "RSA",
                            "-keysize", "2048",
                            "-validity", "10000",
                            "-dname", "CN=Android Debug,O=Android,C=US"
                        ).start().waitFor()
                    } catch (_: Exception) {}
                }
                if (fallbackStore.exists()) {
                    storeFile = fallbackStore
                    storePassword = "android"
                    keyAlias = "androiddebugkey"
                    keyPassword = "android"
                } else {
                    initWith(getByName("debug"))
                }
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfig = signingConfigs.getByName("release")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }
    kotlinOptions {
        jvmTarget = "21"
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(project(":shared"))
    implementation("androidx.webkit:webkit:1.12.1")
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.ui.tooling.preview)
    implementation(libs.androidx.material3)
    implementation(libs.androidx.material.icons.extended)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
}
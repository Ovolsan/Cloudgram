// Release signing: keystore.properties next to the Gradle project root
// (gen/android/keystore.properties) with storeFile, keyAlias and either
// password or storePassword/keyPassword. Without it the release APK is signed
// with the local debug key so that it can still be installed for testing.
val cloudgramKeystoreFile = rootProject.file("keystore.properties")
val cloudgramKeystore: Map<String, String> =
    if (cloudgramKeystoreFile.exists()) {
        cloudgramKeystoreFile.readLines()
            .map { it.trim() }
            .filter { it.isNotEmpty() && !it.startsWith("#") && it.contains("=") }
            .associate { it.substringBefore("=").trim() to it.substringAfter("=").trim() }
    } else {
        emptyMap()
    }
android {
    if (cloudgramKeystoreFile.exists()) {
        signingConfigs {
            create("cloudgramRelease") {
                storeFile = file(cloudgramKeystore.get("storeFile") ?: error("keystore.properties: storeFile is missing"))
                storePassword = cloudgramKeystore.get("storePassword") ?: cloudgramKeystore.get("password")
                keyAlias = cloudgramKeystore.get("keyAlias") ?: error("keystore.properties: keyAlias is missing")
                keyPassword = cloudgramKeystore.get("keyPassword") ?: cloudgramKeystore.get("password")
            }
        }
    }
    buildTypes {
        getByName("release") {
            signingConfig = if (cloudgramKeystoreFile.exists()) {
                signingConfigs.getByName("cloudgramRelease")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }
}

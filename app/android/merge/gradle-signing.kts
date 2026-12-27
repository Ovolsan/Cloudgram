// Release signing: keystore.properties next to the Gradle project root
// (gen/android/keystore.properties) with storeFile, keyAlias and either
// password or storePassword/keyPassword. Without it the release APK is signed
// with the local debug key so that it can still be installed for testing.
val cloudgramKeystoreFile = rootProject.file("keystore.properties")
android {
    if (cloudgramKeystoreFile.exists()) {
        val cloudgramKeystore = java.util.Properties()
        cloudgramKeystoreFile.inputStream().use { cloudgramKeystore.load(it) }
        signingConfigs {
            create("cloudgramRelease") {
                storeFile = file(cloudgramKeystore.getProperty("storeFile") ?: error("keystore.properties: storeFile is missing"))
                storePassword = cloudgramKeystore.getProperty("storePassword") ?: cloudgramKeystore.getProperty("password")
                keyAlias = cloudgramKeystore.getProperty("keyAlias") ?: error("keystore.properties: keyAlias is missing")
                keyPassword = cloudgramKeystore.getProperty("keyPassword") ?: cloudgramKeystore.getProperty("password")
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

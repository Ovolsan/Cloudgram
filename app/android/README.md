# Android-шаблон Cloudgram

Папка `app/src-tauri/gen/android` создаётся командой `npx tauri android init` и в
репозиторий не попадает. Всё, что Cloudgram добавляет к этому сгенерированному
проекту, лежит здесь и переносится туда скриптом `tools/android-prepare.ps1`
(его вызывает `tools/build-android.cmd`). Скрипт можно запускать повторно: он
перезаписывает свои файлы и блоки между метками `CLOUDGRAM`, ничего не дублируя.

## Что куда копируется

| Здесь | В `app/src-tauri/gen/android/` | Как |
| --- | --- | --- |
| `app/src/main/java/com/ovolsan/cloudgram/*.kt` | `app/src/main/java/com/ovolsan/cloudgram/` | копия с заменой; `MainActivity.kt` заменяет сгенерированный |
| `app/src/main/res/xml/file_paths.xml` | `app/src/main/res/xml/` | копия с заменой |
| `app/src/main/res/xml/network_security_config.xml` | `app/src/main/res/xml/` | копия |
| `app/src/debug/res/xml/network_security_config.xml` | `app/src/debug/res/xml/` | копия (отладочной сборке нужен HTTP до dev-сервера) |
| `app/cloudgram-rules.pro` | `app/` | копия; сгенерированный `build.gradle.kts` подхватывает все `*.pro` |
| `merge/manifest-permissions.xml` | `app/src/main/AndroidManifest.xml` | вставка перед `<application>`; разрешения, которые уже есть, пропускаются |
| `merge/manifest-application.xml` | там же | вставка перед `</application>`: служба передачи и проигрыватель |
| `merge/manifest-fileprovider.xml` | там же | вставляется, только если Tauri не создал свой `FileProvider` |
| `merge/manifest-main-activity.xml` | там же | вставка внутрь `MainActivity`: приём файлов через «Поделиться» |
| — | там же | к `<application>` добавляется `android:networkSecurityConfig` |
| `merge/gradle-dependencies.kts` | `app/build.gradle.kts` | дописывается в конец (библиотека `androidx.biometric`) |
| `merge/gradle-signing.kts` | `app/build.gradle.kts` | дописывается, если в файле ещё нет своей подписи выпуска |

Файл `keystore.properties` (если есть `M:\Android\keys\keystore.properties`)
`build-android.cmd` копирует в `gen/android/keystore.properties`. Поддерживаются
ключи `storeFile`, `keyAlias` и либо `password`, либо пара
`storePassword`/`keyPassword`. Без него выпускной APK подписывается отладочным
ключом: поставить для проверки можно, публиковать нельзя.

## Мост Rust ↔ Kotlin

Rust вызывает статические методы через JNI (`app/src-tauri/src/jni_cache.rs`
хранит ссылку на класс `MainActivity`). Имена и сигнатуры менять только вместе с
кодом Rust.

`com.ovolsan.cloudgram.MainActivity` (методы `@JvmStatic` в companion object):

| Метод | Сигнатура JNI | Вызывается из |
| --- | --- | --- |
| `getSupporterSecret(account)` | `(Ljava/lang/String;)Ljava/lang/String;` | `api_secret.rs`, `commands/supporter.rs` |
| `putSupporterSecret(account, secret)` | `(Ljava/lang/String;Ljava/lang/String;)Z` | там же |
| `deleteSupporterSecret(account)` | `(Ljava/lang/String;)Z` | там же |
| `isDeviceAuthenticationAvailable()` | `()Z` | `android_security.rs` |
| `authenticateForSensitiveAction(reason)` | `(Ljava/lang/String;)Z` | `android_security.rs` |
| `configurePrivacy(lock, privacyScreen, timeoutMinutes)` | `(ZZI)Z` | `android_security.rs` |
| `isNetworkAvailable()` | `()Z` | `commands/network.rs` |
| `getTransferEnvironmentJson()` | `()Ljava/lang/String;` | `commands/network.rs` |
| `configureTransferRecovery(wifiOnly, roaming, charging, lowBattery)` | `(ZZZZ)V` | `commands/network.rs` |
| `getCachedPath(uri)` | `(Ljava/lang/String;)Ljava/lang/String;` | `commands/fs.rs` |
| `getLocalFileFromUri(uri)` | `(Ljava/lang/String;)Ljava/lang/String;` | `commands/fs.rs` |
| `saveFileToPublicDownloads(cachePath, name, mime)` | `(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Z` | `commands/fs.rs` |
| `getDeviceDownloadsJson()` | `()Ljava/lang/String;` | `workspace/storage.rs` |
| `openFileExternally(path, mime)` | `(Ljava/lang/String;Ljava/lang/String;)Z` | `lib.rs` |
| `openMediaStream(url, title, mime, mediaId, prefsJson)` | `(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Z` | `lib.rs` |
| `getPlaybackHistory()` | `()Ljava/lang/String;` | `lib.rs` |
| `getAndClearShareCount()` | `()I` | `lib.rs` |
| `getAndClearPendingTransferAction()` | `()Ljava/lang/String;` | `lib.rs` |
| `listCachedFiles()` | `()Ljava/lang/String;` | `lib.rs` |
| `removeCachedPath(uri)` | `(Ljava/lang/String;)V` | `lib.rs` |
| `getSystemDiagnosticsJson()` | `()Ljava/lang/String;` | `lib.rs` |

`com.ovolsan.cloudgram.UploadForegroundService` (загружается через ClassLoader
активности в `upload_service.rs`):

| Метод | Сигнатура JNI |
| --- | --- |
| `startService(context)` | `(Landroid/content/Context;)V` |
| `updateService(context, active, progress, speed, paused)` | `(Landroid/content/Context;IIJZ)V` |
| `stopService(context)` | `(Landroid/content/Context;)V` |

События, которые Kotlin передаёт странице: `share-received` (событие Tauri),
`android-transfer-action`, `android-environment-change`,
`android-playback-history-change` (события `window`).

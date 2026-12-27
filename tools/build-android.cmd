@echo off
rem Сборка Cloudgram для Android: APK для телефонов и планшетов на arm64.
rem Что должно быть установлено, покажет tools\install-android.cmd.
chcp 65001 >nul
setlocal
cd /d "%~dp0..\app" || goto :fail

if not defined CARGO_HOME set "CARGO_HOME=M:\Rust\cargo"
if not defined RUSTUP_HOME set "RUSTUP_HOME=M:\Rust\rustup"
if not defined JAVA_HOME set "JAVA_HOME=M:\Android\jdk-17"
if not defined ANDROID_HOME set "ANDROID_HOME=M:\Android\sdk"
if not defined NDK_HOME set "NDK_HOME=M:\Android\sdk\ndk\27.2.12479018"
if not defined GRADLE_USER_HOME set "GRADLE_USER_HOME=M:\Android\gradle"
set "ANDROID_SDK_ROOT=%ANDROID_HOME%"
rem Линкер NDK ломается на путях с кириллицей, поэтому сборка Rust идёт в отдельной папке.
set "CARGO_TARGET_DIR=M:\Android\cloudgram-target"
set "PATH=%CARGO_HOME%\bin;%JAVA_HOME%\bin;%ANDROID_HOME%\platform-tools;%PATH%"

set "GEN=src-tauri\gen\android"
set "KEYS=M:\Android\keys\keystore.properties"

echo [1/5] Пакеты npm...
call npm install --no-fund --no-audit || goto :fail

if exist "%GEN%\app\build.gradle.kts" goto :have_project
echo [2/5] Создаю Android-проект: npx tauri android init
call npx tauri android init --ci || goto :fail
goto :prepare
:have_project
echo [2/5] Android-проект уже есть, init пропускаю.

:prepare
echo [3/5] Переношу шаблон app\android в %GEN%...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0android-prepare.ps1" -AppDir "%CD%" || goto :fail

echo        Значок Cloudgram для Android...
call npx tauri icon app-icon.svg >nul || goto :fail

echo [4/5] Подпись...
if not exist "%GEN%\keystore.properties" if exist "%KEYS%" copy /y "%KEYS%" "%GEN%\keystore.properties" >nul
if exist "%GEN%\keystore.properties" (
  echo        Ключ: %GEN%\keystore.properties
) else (
  echo        Файла keystore.properties нет: APK будет подписан отладочным ключом.
  echo        Такой APK ставится для проверки, но для публикации и обновлений не годится.
)

echo [5/5] Сборка APK для arm64...
call npx tauri android build --apk --target aarch64 || goto :fail

echo.
echo Готово. APK:
dir /s /b "%GEN%\app\build\outputs\apk\*release*.apk"
pause
exit /b 0

:fail
echo.
echo Сборка остановилась с ошибкой. Проверьте окружение: tools\install-android.cmd
pause
exit /b 1

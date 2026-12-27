@echo off
rem Проверка окружения для сборки Cloudgram под Android.
rem Ничего не скачивает и не устанавливает: только показывает, чего не хватает.
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0..\app"

if not defined CARGO_HOME set "CARGO_HOME=M:\Rust\cargo"
if not defined RUSTUP_HOME set "RUSTUP_HOME=M:\Rust\rustup"
if not defined JAVA_HOME set "JAVA_HOME=M:\Android\jdk-17"
if not defined ANDROID_HOME set "ANDROID_HOME=M:\Android\sdk"
if not defined NDK_HOME set "NDK_HOME=M:\Android\sdk\ndk\27.2.12479018"
if not defined GRADLE_USER_HOME set "GRADLE_USER_HOME=M:\Android\gradle"
set "PATH=%CARGO_HOME%\bin;%JAVA_HOME%\bin;%PATH%"
set /a MISSING=0

echo Папки, которые использует tools\build-android.cmd:
echo   CARGO_HOME       = %CARGO_HOME%
echo   RUSTUP_HOME      = %RUSTUP_HOME%
echo   JAVA_HOME        = %JAVA_HOME%
echo   ANDROID_HOME     = %ANDROID_HOME%
echo   NDK_HOME         = %NDK_HOME%
echo   GRADLE_USER_HOME = %GRADLE_USER_HOME%
echo.

where node >nul 2>nul && (echo [есть] Node.js) || (echo [нет ] Node.js 20 или новее: https://nodejs.org & set /a MISSING+=1)
where npm >nul 2>nul && (echo [есть] npm) || (echo [нет ] npm, ставится вместе с Node.js & set /a MISSING+=1)

if exist "%CARGO_HOME%\bin\cargo.exe" (echo [есть] Rust: %CARGO_HOME%\bin\cargo.exe) else (echo [нет ] Rust в %CARGO_HOME%: установите rustup с https://rustup.rs, указав CARGO_HOME и RUSTUP_HOME & set /a MISSING+=1)

set "HAS_TARGET="
if exist "%CARGO_HOME%\bin\rustup.exe" (
  for /f "delims=" %%T in ('"%CARGO_HOME%\bin\rustup.exe" target list --installed 2^>nul') do if "%%T"=="aarch64-linux-android" set "HAS_TARGET=1"
)
if defined HAS_TARGET (echo [есть] цель Rust aarch64-linux-android) else (echo [нет ] цель Rust aarch64-linux-android: rustup target add aarch64-linux-android & set /a MISSING+=1)

if exist "%JAVA_HOME%\bin\java.exe" (echo [есть] JDK: %JAVA_HOME%) else (echo [нет ] JDK 17 в %JAVA_HOME% & set /a MISSING+=1)

if exist "%ANDROID_HOME%\platform-tools\adb.exe" (echo [есть] Android SDK platform-tools) else (echo [нет ] Android SDK platform-tools в %ANDROID_HOME%\platform-tools & set /a MISSING+=1)

set "HAS_PLATFORM="
for /d %%P in ("%ANDROID_HOME%\platforms\android-*") do set "HAS_PLATFORM=%%~nxP"
if defined HAS_PLATFORM (echo [есть] Android SDK platform: !HAS_PLATFORM!) else (echo [нет ] Android SDK platforms: через sdkmanager поставьте platforms;android-36 & set /a MISSING+=1)

set "HAS_BUILD_TOOLS="
for /d %%B in ("%ANDROID_HOME%\build-tools\*") do set "HAS_BUILD_TOOLS=%%~nxB"
if defined HAS_BUILD_TOOLS (echo [есть] Android build-tools: !HAS_BUILD_TOOLS!) else (echo [нет ] Android build-tools: через sdkmanager поставьте build-tools;35.0.0 & set /a MISSING+=1)

if exist "%NDK_HOME%\source.properties" (echo [есть] Android NDK: %NDK_HOME%) else (echo [нет ] Android NDK в %NDK_HOME%: через sdkmanager поставьте ndk;27.2.12479018 & set /a MISSING+=1)

if exist "node_modules\@tauri-apps\cli" (echo [есть] Tauri CLI в app\node_modules) else (echo [ -- ] Tauri CLI ещё не установлен: его поставит npm install при сборке)

if exist "M:\Android\keys\keystore.properties" (
  echo [есть] ключ подписи: M:\Android\keys\keystore.properties
) else (
  echo [ -- ] ключа подписи M:\Android\keys\keystore.properties нет: APK будет подписан отладочным ключом
)

echo.
if %MISSING%==0 (
  echo Всё нужное на месте. Сборка: tools\build-android.cmd
) else (
  echo Не хватает компонентов: %MISSING%. Установите их и запустите проверку снова.
)
pause

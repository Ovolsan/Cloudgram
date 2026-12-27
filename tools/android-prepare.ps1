# Cloudgram: переносит Android-шаблон из app\android в сгенерированный проект
# app\src-tauri\gen\android. Вызывается из tools\build-android.cmd, можно
# запускать и отдельно. Повторный запуск ничего не дублирует: всё, что скрипт
# дописывает в манифест и build.gradle.kts, стоит между метками CLOUDGRAM и
# каждый раз заменяется целиком.
param(
    [Parameter(Mandatory = $true)][string]$AppDir
)

$ErrorActionPreference = 'Stop'
$AppDir = (Resolve-Path -LiteralPath $AppDir).Path.TrimEnd('\')
$utf8 = New-Object System.Text.UTF8Encoding $false

$template = Join-Path $AppDir 'android'
$merge = Join-Path $template 'merge'
$gen = Join-Path $AppDir 'src-tauri\gen\android'
$genApp = Join-Path $gen 'app'

if (-not (Test-Path (Join-Path $genApp 'build.gradle.kts'))) {
    throw "Не найден $genApp\build.gradle.kts. Сначала выполните: npx tauri android init"
}

function Read-Text([string]$Path) { [System.IO.File]::ReadAllText($Path, $utf8) }
function Write-Text([string]$Path, [string]$Text) { [System.IO.File]::WriteAllText($Path, $Text, $utf8) }
function Indent([string]$Text, [string]$Prefix) {
    (($Text.Trim() -split "`r?`n") | ForEach-Object { if ($_.Trim()) { $Prefix + $_ } else { '' } }) -join "`n"
}

# 1. Исходники Kotlin, ресурсы и правила R8 (поверх сгенерированных файлов).
$sourceApp = Join-Path $template 'app'
Get-ChildItem -Path $sourceApp -Recurse -File | ForEach-Object {
    if ($_.Name -eq 'keystore.properties') { return }
    $relative = $_.FullName.Substring($sourceApp.Length).TrimStart('\', '/')
    $target = Join-Path $genApp $relative
    $targetDir = Split-Path $target -Parent
    if (-not (Test-Path $targetDir)) { New-Item -ItemType Directory -Path $targetDir -Force | Out-Null }
    Copy-Item -LiteralPath $_.FullName -Destination $target -Force
    Write-Host "  шаблон: $relative"
}

# 2. AndroidManifest.xml: разрешения, служба, проигрыватель, приём файлов из «Поделиться».
$manifestPath = Join-Path $genApp 'src\main\AndroidManifest.xml'
$manifest = Read-Text $manifestPath
$manifest = [regex]::Replace($manifest, '(?s)[ \t]*<!-- CLOUDGRAM:(\w+) BEGIN -->.*?<!-- CLOUDGRAM:\1 END -->\r?\n?', '')

$permissionLines = @()
foreach ($line in (Read-Text (Join-Path $merge 'manifest-permissions.xml')) -split "`r?`n") {
    if (-not $line.Trim()) { continue }
    $match = [regex]::Match($line, 'android:name="([^"]+)"')
    if ($match.Success -and $manifest.Contains('"' + $match.Groups[1].Value + '"')) { continue }
    $permissionLines += $line.Trim()
}
if ($permissionLines.Count -gt 0) {
    $block = "    <!-- CLOUDGRAM:permissions BEGIN -->`n" + (Indent ($permissionLines -join "`n") '    ') + "`n    <!-- CLOUDGRAM:permissions END -->`n"
    $at = $manifest.IndexOf('<application')
    if ($at -lt 0) { throw 'В AndroidManifest.xml нет <application>' }
    $lineStart = $manifest.LastIndexOf("`n", $at) + 1
    $manifest = $manifest.Insert($lineStart, $block)
}

$applicationBody = Read-Text (Join-Path $merge 'manifest-application.xml')
if (-not $manifest.Contains('androidx.core.content.FileProvider')) {
    $applicationBody = $applicationBody.TrimEnd() + "`n" + (Read-Text (Join-Path $merge 'manifest-fileprovider.xml'))
}
$block = "        <!-- CLOUDGRAM:application BEGIN -->`n" + (Indent $applicationBody '        ') + "`n        <!-- CLOUDGRAM:application END -->`n"
$at = $manifest.LastIndexOf('</application>')
if ($at -lt 0) { throw 'В AndroidManifest.xml нет </application>' }
$lineStart = $manifest.LastIndexOf("`n", $at) + 1
$manifest = $manifest.Insert($lineStart, $block)

$mainActivity = [regex]::Match($manifest, 'android:name="(\.MainActivity|com\.ovolsan\.cloudgram\.MainActivity)"')
if (-not $mainActivity.Success) { throw 'В AndroidManifest.xml не найдена MainActivity' }
$at = $manifest.IndexOf('</activity>', $mainActivity.Index)
if ($at -lt 0) { throw 'Не найден конец описания MainActivity' }
$block = "            <!-- CLOUDGRAM:share BEGIN -->`n" + (Indent (Read-Text (Join-Path $merge 'manifest-main-activity.xml')) '            ') + "`n            <!-- CLOUDGRAM:share END -->`n"
$lineStart = $manifest.LastIndexOf("`n", $at) + 1
$manifest = $manifest.Insert($lineStart, $block)

if (-not $manifest.Contains('android:networkSecurityConfig=')) {
    $manifest = ([regex]'<application\b').Replace($manifest, '<application android:networkSecurityConfig="@xml/network_security_config"', 1)
}

try { [xml]$manifest | Out-Null } catch { throw "После правки AndroidManifest.xml перестал быть корректным XML: $($_.Exception.Message)" }
Write-Text $manifestPath $manifest
Write-Host '  AndroidManifest.xml обновлён'

# 3. app\build.gradle.kts: библиотека BiometricPrompt и подпись выпуска.
$gradlePath = Join-Path $genApp 'build.gradle.kts'
$gradle = Read-Text $gradlePath
$gradle = [regex]::Replace($gradle, '(?s)\r?\n?// >>> CLOUDGRAM BEGIN.*?// <<< CLOUDGRAM END\r?\n?', "`n")
$gradle = $gradle.TrimEnd() + "`n"
$append = (Read-Text (Join-Path $merge 'gradle-dependencies.kts')).Trim()
if ($gradle -match 'signingConfig\s*=') {
    Write-Host '  подпись выпуска уже настроена в build.gradle.kts, оставляю её как есть'
} else {
    $append += "`n`n" + (Read-Text (Join-Path $merge 'gradle-signing.kts')).Trim()
}
$gradle += "`n// >>> CLOUDGRAM BEGIN (tools\android-prepare.ps1 перезаписывает этот блок)`n" + $append + "`n// <<< CLOUDGRAM END`n"
Write-Text $gradlePath $gradle
Write-Host '  build.gradle.kts обновлён'

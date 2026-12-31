//! Archive selected files and folders into a temporary ZIP before upload.
//!
//! The ZIP is written through a spanning writer: when it grows past the
//! volume size it continues in `<name>.zip.002`, `.003`, … so the result is
//! byte-for-byte the 7-Zip split format (concatenating the volumes gives the
//! ZIP; 7-Zip and WinRAR open it by the `.001` file). A ZIP that fits in one
//! volume is renamed to `<name>.zip`. Writing volumes directly avoids holding
//! the whole archive twice on disk.
//!
//! Artifacts live in the same private `transfer-zips/<uuid>/` staging as
//! folder ZIPs, are registered as temporary artifacts and are removed with
//! `cmd_delete_temp_zip` (the UUID folder goes once its last file is deleted).

use super::{stage_local_source, SourceKind};
use serde::Serialize;
use std::fs::File;
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

/// Telegram's per-file limit and the split size: 2,000,000,000 bytes.
pub const ARCHIVE_VOLUME_BYTES: u64 = crate::crypto::policy::TELEGRAM_MAX_FILE_SIZE;
const MIN_VOLUME_BYTES: u64 = 1024 * 1024;
const MAX_VOLUMES: usize = 999;
const MAX_ARCHIVE_FILES: usize = 100_000;
const MAX_ARCHIVE_NAME_CHARS: usize = 120;
pub const ARCHIVE_PROGRESS_EVENT: &str = "archive-progress";

pub const ARCHIVE_UNSUPPORTED_SOURCE: &str = "ARCHIVE_UNSUPPORTED_SOURCE";
pub const ARCHIVE_INSUFFICIENT_SPACE: &str = "ARCHIVE_INSUFFICIENT_SPACE";
pub const ARCHIVE_SOURCE_CHANGED: &str = "ARCHIVE_SOURCE_CHANGED";
pub const ARCHIVE_INVALID_SOURCE: &str = "ARCHIVE_INVALID_SOURCE";
pub const ARCHIVE_FAILED: &str = "ARCHIVE_FAILED";

fn tagged(code: &str, detail: impl std::fmt::Display) -> String {
    crate::error_codes::tagged(code, detail)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveProgress {
    pub archive_name: String,
    pub processed_bytes: u64,
    pub total_bytes: u64,
    /// The file being read right now, relative to the archive root.
    pub current_file: String,
}

pub const ARCHIVE_CANCELLED: &str = "ARCHIVE_CANCELLED";
/// A single open or read slower than this is written to the log.
const SLOW_STEP: Duration = Duration::from_secs(5);

/// Archive names whose packing the user asked to stop.
static CANCELLED: std::sync::LazyLock<std::sync::Mutex<std::collections::HashSet<String>>> =
    std::sync::LazyLock::new(Default::default);

fn cancel_requested(name: &str) -> bool {
    CANCELLED
        .lock()
        .map(|set| set.contains(name))
        .unwrap_or(false)
}

/// Stop packing the archive started under `archive_name`.
#[tauri::command]
pub fn cmd_cancel_archive(archive_name: String) {
    if let Ok(mut set) = CANCELLED.lock() {
        set.insert(archive_name);
    }
}

/// Extensions whose content is already compressed: stored, not deflated.
const STORED_EXTENSIONS: &[&str] = &[
    // images
    "jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "avif", "jxl", "jfif", // video
    "mp4", "m4v", "mkv", "mov", "avi", "webm", "3gp", "wmv", "flv", "ts", "mts", "m2ts",
    // audio
    "mp3", "m4a", "aac", "ogg", "oga", "opus", "flac", "wma", "amr",
    // archives and packages
    "zip", "rar", "7z", "gz", "tgz", "bz2", "tbz2", "xz", "txz", "zst", "lz4", "lzma", "cab", "apk",
    "aab", "jar", "xapk", "ipa", "dmg", "deb", "rpm", "msi",
    // zipped office/e-book containers
    "docx", "xlsx", "pptx", "odt", "ods", "odp", "epub",
];

fn is_precompressed(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            STORED_EXTENSIONS
                .iter()
                .any(|known| known.eq_ignore_ascii_case(extension))
        })
}

/// A filesystem-safe base name (without `.zip`).
pub fn sanitize_archive_name(raw: &str) -> String {
    let mut name = raw.trim();
    // Byte slicing would panic inside a multi-byte letter ("…Альф v3" ends with
    // a two-byte letter four bytes from the end), which left the command
    // without an answer and the packing stuck at 0%.
    if name.len() > 4
        && name
            .get(name.len() - 4..)
            .is_some_and(|tail| tail.eq_ignore_ascii_case(".zip"))
    {
        name = &name[..name.len() - 4];
    }
    let cleaned: String = name
        .chars()
        .map(|character| {
            if character.is_control()
                || matches!(
                    character,
                    '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
                )
            {
                '_'
            } else {
                character
            }
        })
        .take(MAX_ARCHIVE_NAME_CHARS)
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').trim().to_string();
    if cleaned.is_empty() {
        return "archive".to_string();
    }
    let stem = cleaned
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit());
    if reserved {
        format!("_{cleaned}")
    } else {
        cleaned
    }
}

#[derive(Debug, Clone)]
pub(crate) struct Entry {
    source: PathBuf,
    name: String,
    directory: bool,
    size: u64,
    modified: Option<SystemTime>,
}

fn unique_top_level(name: String, used: &mut std::collections::HashSet<String>) -> String {
    if used.insert(name.to_lowercase()) {
        return name;
    }
    let path = Path::new(&name);
    let stem = path
        .file_stem()
        .map(|stem| stem.to_string_lossy().to_string())
        .unwrap_or_else(|| name.clone());
    let extension = path
        .extension()
        .map(|extension| format!(".{}", extension.to_string_lossy()))
        .unwrap_or_default();
    (2..)
        .map(|index| format!("{stem} ({index}){extension}"))
        .find(|candidate| used.insert(candidate.to_lowercase()))
        .expect("an unused name exists")
}

/// Expand sources into ZIP entries. Folders are walked recursively with
/// paths relative to the folder's parent, so `Photos/2024/a.jpg` keeps the
/// folder itself. Symbolic links inside folders are skipped.
pub(crate) fn collect_entries(sources: &[PathBuf]) -> Result<(Vec<Entry>, u64), String> {
    let mut entries = Vec::new();
    let mut total = 0u64;
    let mut files = 0usize;
    let mut used = std::collections::HashSet::new();
    for source in sources {
        let metadata = std::fs::metadata(source).map_err(|error| {
            tagged(
                ARCHIVE_INVALID_SOURCE,
                format!("Unable to read {}: {error}", source.display()),
            )
        })?;
        let base = source
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "item".to_string());
        let base = unique_top_level(base, &mut used);
        if metadata.is_file() {
            files += 1;
            total = total.saturating_add(metadata.len());
            entries.push(Entry {
                source: source.clone(),
                name: base,
                directory: false,
                size: metadata.len(),
                modified: metadata.modified().ok(),
            });
            continue;
        }
        if !metadata.is_dir() {
            return Err(tagged(
                ARCHIVE_INVALID_SOURCE,
                format!("{} is not a file or folder", source.display()),
            ));
        }
        for item in walkdir::WalkDir::new(source)
            .follow_links(false)
            .sort_by_file_name()
        {
            let item = item.map_err(|error| {
                tagged(
                    ARCHIVE_INVALID_SOURCE,
                    format!("Unable to read folder entry: {error}"),
                )
            })?;
            if item.file_type().is_symlink() {
                log::warn!("Archive skips symbolic link {}", item.path().display());
                continue;
            }
            let relative = item.path().strip_prefix(source).unwrap_or(item.path());
            let mut name = base.clone();
            for component in relative.components() {
                name.push('/');
                name.push_str(&component.as_os_str().to_string_lossy());
            }
            let metadata = item.metadata().map_err(|error| {
                tagged(
                    ARCHIVE_INVALID_SOURCE,
                    format!("Unable to read {}: {error}", item.path().display()),
                )
            })?;
            if item.file_type().is_dir() {
                entries.push(Entry {
                    source: item.path().to_path_buf(),
                    name: format!("{name}/"),
                    directory: true,
                    size: 0,
                    modified: metadata.modified().ok(),
                });
            } else if item.file_type().is_file() {
                files += 1;
                if files > MAX_ARCHIVE_FILES {
                    return Err(tagged(
                        ARCHIVE_INVALID_SOURCE,
                        format!("The selection exceeds {MAX_ARCHIVE_FILES} files"),
                    ));
                }
                total = total.saturating_add(metadata.len());
                entries.push(Entry {
                    source: item.path().to_path_buf(),
                    name,
                    directory: false,
                    size: metadata.len(),
                    modified: metadata.modified().ok(),
                });
            }
        }
    }
    if files > MAX_ARCHIVE_FILES {
        return Err(tagged(
            ARCHIVE_INVALID_SOURCE,
            format!("The selection exceeds {MAX_ARCHIVE_FILES} files"),
        ));
    }
    Ok((entries, total))
}

/// Upper bound of ZIP structure bytes per entry (local header, ZIP64 extra,
/// data descriptor, central directory record) besides the name twice.
fn archive_overhead(entries: &[Entry]) -> u64 {
    entries
        .iter()
        .map(|entry| 200 + 2 * entry.name.len() as u64)
        .sum::<u64>()
        + 1024
}

fn volume_path(directory: &Path, base: &str, index: usize) -> PathBuf {
    directory.join(format!("{base}.zip.{:03}", index + 1))
}

/// A `Write + Seek` sink that spans fixed-size volume files.
struct VolumeWriter {
    directory: PathBuf,
    base: String,
    volume_size: u64,
    volumes: Vec<File>,
    cursors: Vec<u64>,
    position: u64,
    length: u64,
}

impl VolumeWriter {
    fn new(directory: &Path, base: &str, volume_size: u64) -> Self {
        Self {
            directory: directory.to_path_buf(),
            base: base.to_string(),
            volume_size,
            volumes: Vec::new(),
            cursors: Vec::new(),
            position: 0,
            length: 0,
        }
    }

    fn paths(&self) -> Vec<PathBuf> {
        (0..self.volumes.len())
            .map(|index| volume_path(&self.directory, &self.base, index))
            .collect()
    }

    fn ensure_volume(&mut self, index: usize) -> std::io::Result<()> {
        while self.volumes.len() <= index {
            if self.volumes.len() >= MAX_VOLUMES {
                return Err(std::io::Error::other(
                    "The archive needs more than 999 volumes",
                ));
            }
            let path = volume_path(&self.directory, &self.base, self.volumes.len());
            let mut options = std::fs::OpenOptions::new();
            options.create_new(true).read(true).write(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            self.volumes.push(options.open(path)?);
            self.cursors.push(0);
        }
        Ok(())
    }

    fn sync(&mut self) -> std::io::Result<()> {
        for file in &mut self.volumes {
            file.flush()?;
            file.sync_all()?;
        }
        Ok(())
    }
}

impl Write for VolumeWriter {
    fn write(&mut self, buffer: &[u8]) -> std::io::Result<usize> {
        if buffer.is_empty() {
            return Ok(0);
        }
        let index = usize::try_from(self.position / self.volume_size)
            .map_err(|_| std::io::Error::other("Archive offset is out of range"))?;
        let offset = self.position % self.volume_size;
        self.ensure_volume(index)?;
        let room = usize::try_from(self.volume_size - offset).unwrap_or(usize::MAX);
        let count = buffer.len().min(room);
        let file = &mut self.volumes[index];
        if self.cursors[index] != offset {
            file.seek(SeekFrom::Start(offset))?;
        }
        let written = file.write(&buffer[..count])?;
        self.cursors[index] = offset + written as u64;
        self.position += written as u64;
        self.length = self.length.max(self.position);
        Ok(written)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.volumes.iter_mut().try_for_each(|file| file.flush())
    }
}

impl Seek for VolumeWriter {
    fn seek(&mut self, target: SeekFrom) -> std::io::Result<u64> {
        let next = match target {
            SeekFrom::Start(offset) => Some(offset),
            SeekFrom::Current(delta) => self.position.checked_add_signed(delta),
            SeekFrom::End(delta) => self.length.checked_add_signed(delta),
        }
        .ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Invalid archive seek")
        })?;
        self.position = next;
        Ok(next)
    }
}

fn zip_time(time: Option<SystemTime>) -> Option<zip::DateTime> {
    let seconds = time?.duration_since(SystemTime::UNIX_EPOCH).ok()?.as_secs();
    let days = i64::try_from(seconds / 86_400).ok()?;
    let remainder = seconds % 86_400;
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    zip::DateTime::from_date_and_time(
        u16::try_from(year).ok()?,
        u8::try_from(month).ok()?,
        u8::try_from(day).ok()?,
        u8::try_from(remainder / 3_600).ok()?,
        u8::try_from(remainder % 3_600 / 60).ok()?,
        u8::try_from(remainder % 60).ok()?,
    )
    .ok()
}

fn io_error(context: &str, error: std::io::Error) -> String {
    if error.kind() == std::io::ErrorKind::StorageFull {
        tagged(
            ARCHIVE_INSUFFICIENT_SPACE,
            format!("The device ran out of space while {context}"),
        )
    } else {
        tagged(ARCHIVE_FAILED, format!("Failed while {context}: {error}"))
    }
}

/// Write `entries` as `<base>.zip` (or `<base>.zip.001…` when larger than
/// `volume_size`) inside `directory`. Returns the artifact paths in order.
/// On error every volume created so far is removed.
pub(crate) fn write_archive(
    entries: &[Entry],
    directory: &Path,
    base: &str,
    volume_size: u64,
    progress: &mut dyn FnMut(u64, &str),
    stop: &dyn Fn() -> bool,
) -> Result<Vec<PathBuf>, String> {
    let mut writer = zip::ZipWriter::new(BufWriter::with_capacity(
        1024 * 1024,
        VolumeWriter::new(directory, base, volume_size),
    ));
    let result = (|| {
        let mut processed = 0u64;
        let mut buffer = vec![0u8; 1024 * 1024];
        for entry in entries {
            let mut options =
                zip::write::SimpleFileOptions::default().large_file(entry.size >= 0xF000_0000);
            if let Some(time) = zip_time(entry.modified) {
                options = options.last_modified_time(time);
            }
            if entry.directory {
                writer
                    .add_directory(&entry.name, options)
                    .map_err(|error| tagged(ARCHIVE_FAILED, format!("{}: {error}", entry.name)))?;
                continue;
            }
            options = if is_precompressed(&entry.name) {
                options.compression_method(zip::CompressionMethod::Stored)
            } else {
                options
                    .compression_method(zip::CompressionMethod::Deflated)
                    .compression_level(Some(1))
            };
            writer
                .start_file(&entry.name, options)
                .map_err(|error| tagged(ARCHIVE_FAILED, format!("{}: {error}", entry.name)))?;
            progress(processed, &entry.name);
            let opened = Instant::now();
            let mut source = File::open(&entry.source)
                .map_err(|error| io_error(&format!("opening {}", entry.name), error))?;
            if opened.elapsed() >= SLOW_STEP {
                log::warn!(
                    "[ARCHIVE] Opening {} took {:?}",
                    entry.name,
                    opened.elapsed()
                );
            }
            let mut copied = 0u64;
            let mut slow_reported = false;
            loop {
                if stop() {
                    return Err(tagged(ARCHIVE_CANCELLED, "Packing was cancelled"));
                }
                let started = Instant::now();
                let read = source
                    .read(&mut buffer)
                    .map_err(|error| io_error(&format!("reading {}", entry.name), error))?;
                if !slow_reported && started.elapsed() >= SLOW_STEP {
                    slow_reported = true;
                    log::warn!(
                        "[ARCHIVE] Reading {} is slow: {:?} for one block after {} bytes (cloud or network drive?)",
                        entry.name,
                        started.elapsed(),
                        copied
                    );
                }
                if read == 0 {
                    break;
                }
                copied += read as u64;
                if copied > entry.size {
                    return Err(tagged(
                        ARCHIVE_SOURCE_CHANGED,
                        format!("{} grew while it was being archived", entry.name),
                    ));
                }
                writer
                    .write_all(&buffer[..read])
                    .map_err(|error| io_error(&format!("writing {}", entry.name), error))?;
                processed += read as u64;
                progress(processed, &entry.name);
            }
            if copied != entry.size {
                return Err(tagged(
                    ARCHIVE_SOURCE_CHANGED,
                    format!("{} changed while it was being archived", entry.name),
                ));
            }
        }
        Ok(())
    })();
    let finished = result.and_then(|()| {
        writer
            .finish()
            .map_err(|error| tagged(ARCHIVE_FAILED, format!("Failed to finalize: {error}")))
    });
    let mut volumes = match finished {
        Ok(buffered) => buffered
            .into_inner()
            .map_err(|error| io_error("flushing the archive", error.into_error())),
        Err(error) => {
            // Drop the writer (closing files) before removing what it created.
            remove_volumes(directory, base);
            return Err(error);
        }
    };
    let paths = match volumes
        .as_mut()
        .map(|volumes| volumes.sync().map(|()| volumes.paths()))
    {
        Ok(Ok(paths)) => paths,
        Ok(Err(error)) => {
            remove_volumes(directory, base);
            return Err(io_error("saving the archive", error));
        }
        Err(error) => {
            remove_volumes(directory, base);
            return Err(error.clone());
        }
    };
    drop(volumes);
    if paths.len() == 1 {
        let single = directory.join(format!("{base}.zip"));
        if let Err(error) = std::fs::rename(&paths[0], &single) {
            remove_volumes(directory, base);
            return Err(io_error("naming the archive", error));
        }
        return Ok(vec![single]);
    }
    Ok(paths)
}

fn remove_volumes(directory: &Path, base: &str) {
    for index in 0..MAX_VOLUMES {
        let path = volume_path(directory, base, index);
        if std::fs::remove_file(&path).is_err() && !path.exists() {
            break;
        }
    }
    let _ = std::fs::remove_file(directory.join(format!("{base}.zip")));
}

fn is_content_uri(path: &str) -> bool {
    path.contains("content://") || path.contains("msf:") || path.contains("msf%")
}

/// Resolve one requested path to a local file or folder. Android content
/// URIs are copied into the app cache by the existing staging bridge; the
/// copy is returned as the second value so it can be removed afterwards.
fn stage_source(path: String) -> Result<(PathBuf, Option<String>), String> {
    if is_content_uri(&path) {
        #[cfg(target_os = "android")]
        {
            let (local, temporary) = stage_local_source(path.clone(), SourceKind::File)
                .map_err(|error| tagged(ARCHIVE_UNSUPPORTED_SOURCE, error))?;
            if !Path::new(&local).is_file() {
                return Err(tagged(
                    ARCHIVE_UNSUPPORTED_SOURCE,
                    "Only single files can be archived from a content URI",
                ));
            }
            return Ok((PathBuf::from(local), temporary));
        }
        #[cfg(not(target_os = "android"))]
        return Err(tagged(
            ARCHIVE_UNSUPPORTED_SOURCE,
            "Content URIs are only supported on Android",
        ));
    }
    let (local, temporary) = stage_local_source(path, SourceKind::Folder)?;
    Ok((PathBuf::from(local), temporary))
}

/// Archive files and folders for upload. Returns `<name>.zip`, or the
/// `<name>.zip.001…` volumes in order when the archive exceeds the volume
/// size (2,000,000,000 bytes unless `volume_bytes` asks for less, e.g. to
/// leave room for encryption overhead). Emits `archive-progress`.
#[tauri::command]
pub async fn cmd_archive_for_upload(
    paths: Vec<String>,
    archive_name: String,
    volume_bytes: Option<u64>,
    app: tauri::AppHandle,
) -> Result<Vec<String>, String> {
    use futures::FutureExt;
    // A panic would leave the interface waiting forever; report it instead.
    match std::panic::AssertUnwindSafe(archive_for_upload(paths, archive_name, volume_bytes, app))
        .catch_unwind()
        .await
    {
        Ok(result) => result,
        Err(panic) => {
            let detail = panic
                .downcast_ref::<String>()
                .cloned()
                .or_else(|| panic.downcast_ref::<&str>().map(|text| text.to_string()))
                .unwrap_or_else(|| "unknown panic".into());
            log::error!("[ARCHIVE] Packing stopped by an internal error: {detail}");
            Err(tagged(ARCHIVE_FAILED, format!("Internal error: {detail}")))
        }
    }
}

async fn archive_for_upload(
    paths: Vec<String>,
    archive_name: String,
    volume_bytes: Option<u64>,
    app: tauri::AppHandle,
) -> Result<Vec<String>, String> {
    use tauri::Emitter;
    log::warn!("[ARCHIVE] Request for {} path(s)", paths.len());
    if paths.is_empty() {
        return Err(tagged(ARCHIVE_INVALID_SOURCE, "Nothing was selected"));
    }
    let volume_size = volume_bytes
        .unwrap_or(ARCHIVE_VOLUME_BYTES)
        .clamp(MIN_VOLUME_BYTES, ARCHIVE_VOLUME_BYTES);
    let base = sanitize_archive_name(&archive_name);
    let zip_root = super::zip_upload::zip_artifact_root(&app)?;
    let artifact_directory = zip_root.join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&artifact_directory)
        .map_err(|error| format!("Unable to create private ZIP staging: {error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&artifact_directory, std::fs::Permissions::from_mode(0o700))
            .map_err(|error| format!("Unable to protect private ZIP staging: {error}"))?;
    }

    let event_name = archive_name.clone();
    let directory = artifact_directory.clone();
    let task_base = base.clone();
    let progress_app = app.clone();
    log::warn!("[ARCHIVE] Staging folder ready, starting the worker");
    let outcome = tokio::task::spawn_blocking(move || {
        let mut temporaries = Vec::new();
        let result = (|| {
            let mut sources = Vec::new();
            log::warn!("[ARCHIVE] Worker started");
            for path in paths {
                let (local, temporary) = stage_source(path)?;
                temporaries.extend(temporary);
                let kind = std::fs::metadata(&local)
                    .map(|metadata| if metadata.is_dir() { "folder" } else { "file" })
                    .unwrap_or("unreadable");
                log::warn!("[ARCHIVE] Source is a {kind}");
                sources.push(local);
            }
            let listed = Instant::now();
            let (entries, total) = collect_entries(&sources)?;
            if entries.is_empty() {
                return Err(tagged(ARCHIVE_INVALID_SOURCE, "Nothing to archive"));
            }
            log::warn!(
                "[ARCHIVE] Packing {} entries, {} bytes (listed in {:?})",
                entries.len(),
                total,
                listed.elapsed()
            );
            #[cfg(not(target_os = "ios"))]
            {
                let required = total
                    .saturating_add(archive_overhead(&entries))
                    .saturating_add(crate::workspace::device_cache::SPACE_RESERVE);
                let available = crate::workspace::device_cache::available_bytes(&directory)
                    .map_err(|error| {
                        tagged(
                            ARCHIVE_INSUFFICIENT_SPACE,
                            format!("Unable to read free space: {error}"),
                        )
                    })?;
                if available < required {
                    return Err(tagged(
                        ARCHIVE_INSUFFICIENT_SPACE,
                        format!("{required} bytes are needed but only {available} are free"),
                    ));
                }
            }
            let emit = |processed: u64, current: &str| {
                let _ = progress_app.emit(
                    ARCHIVE_PROGRESS_EVENT,
                    ArchiveProgress {
                        archive_name: event_name.clone(),
                        processed_bytes: processed,
                        total_bytes: total,
                        current_file: current.to_string(),
                    },
                );
            };
            emit(0, "");
            let mut last = Instant::now();
            let mut last_file = String::new();
            let mut report = |processed: u64, current: &str| {
                if current != last_file || last.elapsed() >= Duration::from_millis(200) {
                    last = Instant::now();
                    last_file = current.to_string();
                    emit(processed, current);
                }
            };
            let stop_name = event_name.clone();
            let stop = move || cancel_requested(&stop_name);
            let started = Instant::now();
            let paths = write_archive(
                &entries,
                &directory,
                &task_base,
                volume_size,
                &mut report,
                &stop,
            )?;
            emit(total, "");
            log::warn!(
                "[ARCHIVE] Packed {} bytes in {:?}",
                total,
                started.elapsed()
            );
            log::info!(
                "Archived {} entries ({} bytes) into {} artifact(s)",
                entries.len(),
                total,
                paths.len()
            );
            Ok(paths)
        })();
        for temporary in temporaries {
            let _ = std::fs::remove_file(&temporary);
        }
        result
    })
    .await
    .map_err(|error| tagged(ARCHIVE_FAILED, format!("Archive task failed: {error}")))
    .and_then(|result| result);

    if let Ok(mut set) = CANCELLED.lock() {
        set.remove(&archive_name);
    }
    if let Err(error) = &outcome {
        log::warn!("[ARCHIVE] Packing failed: {error}");
    }
    let cleanup = || {
        remove_volumes(&artifact_directory, &base);
        let _ = std::fs::remove_dir(&artifact_directory);
    };
    let paths = match outcome {
        Ok(paths) => paths,
        Err(error) => {
            cleanup();
            return Err(error);
        }
    };
    let mut registered = Vec::with_capacity(paths.len());
    for path in &paths {
        match crate::temp_artifacts::register(path) {
            Ok(canonical) => registered.push(canonical.to_string_lossy().to_string()),
            Err(error) => {
                for path in &registered {
                    let _ = crate::temp_artifacts::delete_registered(Path::new(path));
                }
                cleanup();
                return Err(error);
            }
        }
    }
    Ok(registered)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cyrillic_names_do_not_panic() {
        assert_eq!(
            sanitize_archive_name("Смена одежды для Альф v3"),
            "Смена одежды для Альф v3"
        );
        assert_eq!(sanitize_archive_name("Альф v3.zip"), "Альф v3");
        assert_eq!(sanitize_archive_name("Фото"), "Фото");
        assert_eq!(sanitize_archive_name("ab"), "ab");
    }

    fn scratch() -> PathBuf {
        let directory =
            std::env::temp_dir().join(format!("cg-archive-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        directory
    }

    fn pseudo_random(length: usize, seed: u64) -> Vec<u8> {
        let mut state = seed | 1;
        (0..length)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                state as u8
            })
            .collect()
    }

    fn concatenate(paths: &[PathBuf]) -> Vec<u8> {
        paths
            .iter()
            .flat_map(|path| std::fs::read(path).unwrap())
            .collect()
    }

    #[test]
    fn small_archive_is_a_single_zip_with_relative_paths() {
        let root = scratch();
        let folder = root.join("Photos");
        std::fs::create_dir_all(folder.join("2024/empty")).unwrap();
        std::fs::write(folder.join("2024/a.txt"), b"hello hello hello").unwrap();
        std::fs::write(folder.join("b.jpg"), pseudo_random(1000, 3)).unwrap();
        let loose = root.join("notes.txt");
        std::fs::write(&loose, b"notes").unwrap();
        let out = root.join("out");
        std::fs::create_dir(&out).unwrap();

        let (entries, total) = collect_entries(&[folder, loose]).unwrap();
        assert_eq!(total, 17 + 1000 + 5);
        let mut calls = 0;
        let paths = write_archive(
            &entries,
            &out,
            "bundle",
            1 << 30,
            &mut |_, _| calls += 1,
            &|| false,
        )
        .unwrap();
        assert!(calls > 0);
        assert_eq!(paths, vec![out.join("bundle.zip")]);

        let mut archive = zip::ZipArchive::new(File::open(&paths[0]).unwrap()).unwrap();
        let mut names: Vec<String> = archive
            .file_names()
            .map(|name| name.unwrap().to_string())
            .collect();
        names.sort();
        assert_eq!(
            names,
            vec![
                "Photos/",
                "Photos/2024/",
                "Photos/2024/a.txt",
                "Photos/2024/empty/",
                "Photos/b.jpg",
                "notes.txt"
            ]
        );
        assert_eq!(
            archive.by_name("Photos/b.jpg").unwrap().compression(),
            zip::CompressionMethod::Stored
        );
        let mut text = String::new();
        let mut file = archive.by_name("Photos/2024/a.txt").unwrap();
        assert_eq!(file.compression(), zip::CompressionMethod::Deflated);
        file.read_to_string(&mut text).unwrap();
        assert_eq!(text, "hello hello hello");
        drop(file);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn large_archive_splits_into_exact_volumes() {
        let root = scratch();
        let first = root.join("one.bin");
        let second = root.join("two.mp4");
        let one = pseudo_random(70_000, 7);
        let two = pseudo_random(45_000, 11);
        std::fs::write(&first, &one).unwrap();
        std::fs::write(&second, &two).unwrap();
        let out = root.join("out");
        std::fs::create_dir(&out).unwrap();

        let volume = 32 * 1024;
        let (entries, _) = collect_entries(&[first, second]).unwrap();
        let paths =
            write_archive(&entries, &out, "big", volume, &mut |_, _| {}, &|| false).unwrap();
        assert!(paths.len() >= 4, "expected several volumes: {paths:?}");
        for (index, path) in paths.iter().enumerate() {
            assert_eq!(
                path.file_name().unwrap().to_string_lossy(),
                format!("big.zip.{:03}", index + 1)
            );
            let size = std::fs::metadata(path).unwrap().len();
            if index + 1 < paths.len() {
                assert_eq!(size, volume);
            } else {
                assert!(size > 0 && size <= volume);
            }
        }
        assert!(!out.join("big.zip").exists());

        // The concatenated volumes are a valid ZIP with the original data.
        let joined = concatenate(&paths);
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(joined)).unwrap();
        let mut data = Vec::new();
        archive
            .by_name("one.bin")
            .unwrap()
            .read_to_end(&mut data)
            .unwrap();
        assert_eq!(data, one);
        data.clear();
        archive
            .by_name("two.mp4")
            .unwrap()
            .read_to_end(&mut data)
            .unwrap();
        assert_eq!(data, two);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn exact_multiple_does_not_create_an_empty_volume() {
        let root = scratch();
        let mut writer = VolumeWriter::new(&root, "x", 10);
        writer.write_all(&[1u8; 20]).unwrap();
        writer.seek(SeekFrom::Start(5)).unwrap();
        writer.write_all(&[2u8; 10]).unwrap();
        writer.sync().unwrap();
        let paths = writer.paths();
        assert_eq!(paths.len(), 2);
        let joined = concatenate(&paths);
        assert_eq!(&joined[..5], &[1u8; 5]);
        assert_eq!(&joined[5..15], &[2u8; 10]);
        assert_eq!(&joined[15..], &[1u8; 5]);
        drop(writer);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn source_change_is_detected_and_cleaned_up() {
        let root = scratch();
        let file = root.join("a.txt");
        std::fs::write(&file, b"12345").unwrap();
        let (mut entries, _) = collect_entries(std::slice::from_ref(&file)).unwrap();
        entries[0].size = 3;
        let out = root.join("out");
        std::fs::create_dir(&out).unwrap();
        let error =
            write_archive(&entries, &out, "a", 1 << 20, &mut |_, _| {}, &|| false).unwrap_err();
        assert!(error.starts_with("[ARCHIVE_SOURCE_CHANGED]"), "{error}");
        assert_eq!(std::fs::read_dir(&out).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn duplicate_top_level_names_are_renamed() {
        let root = scratch();
        std::fs::create_dir_all(root.join("a")).unwrap();
        std::fs::create_dir_all(root.join("b")).unwrap();
        std::fs::write(root.join("a/x.txt"), b"1").unwrap();
        std::fs::write(root.join("b/x.txt"), b"2").unwrap();
        let (entries, _) = collect_entries(&[root.join("a/x.txt"), root.join("b/x.txt")]).unwrap();
        let names: Vec<_> = entries.iter().map(|entry| entry.name.as_str()).collect();
        assert_eq!(names, vec!["x.txt", "x (2).txt"]);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn archive_names_are_sanitized() {
        assert_eq!(sanitize_archive_name("My: files?.zip"), "My_ files_");
        assert_eq!(sanitize_archive_name("  ..  "), "archive");
        assert_eq!(sanitize_archive_name("con"), "_con");
        assert_eq!(sanitize_archive_name("COM1.txt"), "_COM1.txt");
        assert_eq!(sanitize_archive_name("a/b\\c"), "a_b_c");
        assert_eq!(sanitize_archive_name(&"x".repeat(300)).len(), 120);
    }

    #[test]
    fn precompressed_types_are_stored() {
        assert!(is_precompressed("a/B.JPG"));
        assert!(is_precompressed("movie.mkv"));
        assert!(!is_precompressed("notes.txt"));
        assert!(!is_precompressed("noext"));
    }

    #[test]
    fn zip_times_convert_from_unix() {
        let time = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        let converted = zip_time(Some(time)).unwrap();
        assert_eq!(
            (
                converted.year(),
                converted.month(),
                converted.day(),
                converted.hour(),
                converted.minute()
            ),
            (2023, 11, 14, 22, 13)
        );
        assert!(zip_time(Some(SystemTime::UNIX_EPOCH)).is_none());
    }
}

/// A line from the interface for the log file, so a stuck step can be found.
#[tauri::command]
pub fn cmd_ui_log(message: String) {
    let line: String = message.chars().take(500).collect();
    log::warn!("{line}");
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathInfo {
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
}

/// Whether each path is a folder and how large a file is, to decide what
/// gets packed. Paths that cannot be read (Android content URIs) report a
/// file of size 0 and are uploaded as they are.
#[tauri::command]
pub fn cmd_path_info(paths: Vec<String>) -> Vec<PathInfo> {
    paths
        .into_iter()
        .map(|path| {
            let metadata = if is_content_uri(&path) {
                None
            } else {
                std::fs::metadata(&path).ok()
            };
            PathInfo {
                is_dir: metadata.as_ref().is_some_and(|m| m.is_dir()),
                size: metadata
                    .as_ref()
                    .filter(|m| m.is_file())
                    .map_or(0, |m| m.len()),
                path,
            }
        })
        .collect()
}

#[cfg(test)]
mod path_info_tests {
    use super::cmd_path_info;

    #[test]
    fn reports_folders_and_file_sizes() {
        let root = std::env::temp_dir().join(format!("cg-path-info-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let dir = &root;
        let file = dir.join("icon.png");
        std::fs::write(&file, [0u8; 10]).unwrap();
        let info = cmd_path_info(vec![
            dir.to_string_lossy().into_owned(),
            file.to_string_lossy().into_owned(),
            dir.join("missing").to_string_lossy().into_owned(),
        ]);
        let _ = std::fs::remove_dir_all(dir);
        assert!(info[0].is_dir);
        assert!(!info[1].is_dir && info[1].size == 10);
        assert!(!info[2].is_dir && info[2].size == 0);
    }
}

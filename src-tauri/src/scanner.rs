use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::MimeType;
use lofty::probe::Probe;
use lofty::tag::Accessor;
use sha2::{Digest, Sha256};
use walkdir::WalkDir;

use crate::db::{now_ms, Database};
use crate::models::{ScanProgressEvent, ScanResult, Track};

const AUDIO_EXTS: &[&str] = &["mp3", "flac", "m4a", "wav", "ogg", "aac", "opus"];

pub fn is_supported_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| AUDIO_EXTS.contains(&ext.to_lowercase().as_str()))
        .unwrap_or(false)
}

pub fn make_local_track_id(path: &Path) -> String {
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut hasher = Sha256::new();
    hasher.update(canonical.to_string_lossy().as_bytes());
    let digest = hasher.finalize();
    let hex: String = digest.iter().take(12).map(|b| format!("{:02x}", b)).collect();
    format!("loc_{hex}")
}

fn parse_filename_fallback(path: &Path) -> (String, String) {
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("未知曲目")
        .trim();

    if let Some((left, right)) = stem.split_once(" - ") {
        let artist = left.trim();
        let title = right.trim();
        if !artist.is_empty() && !title.is_empty() {
            return (title.to_string(), artist.to_string());
        }
    }
    (stem.to_string(), "未知歌手".to_string())
}

fn cover_ext_and_mime(mime: Option<&MimeType>) -> (&'static str, &'static str) {
    match mime {
        Some(MimeType::Png) => ("png", "image/png"),
        Some(MimeType::Gif) => ("gif", "image/gif"),
        Some(MimeType::Bmp) => ("bmp", "image/bmp"),
        Some(MimeType::Tiff) => ("tiff", "image/tiff"),
        _ => ("jpg", "image/jpeg"),
    }
}

fn hash_bytes_hex16(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    let digest = hasher.finalize();
    digest.iter().take(8).map(|b| format!("{:02x}", b)).collect()
}

pub fn extract_cover_bytes_from_file(path: &Path) -> Option<(Vec<u8>, &'static str, &'static str)> {
    let probe = Probe::open(path).ok()?;
    let tagged = probe.read().ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    let pic = tag.pictures().first()?;
    let data = pic.data();
    if data.is_empty() || data.len() > 8 * 1024 * 1024 {
        return None;
    }
    let (ext, mime) = cover_ext_and_mime(pic.mime_type());
    Some((data.to_vec(), ext, mime))
}

fn extract_cover_if_present(
    tagged_file: &lofty::file::TaggedFile,
    _track_id: &str,
    cover_dir: &Path,
) -> Option<String> {
    let tag = tagged_file
        .primary_tag()
        .or_else(|| tagged_file.first_tag())?;
    let pic = tag.pictures().first()?;
    let data = pic.data();
    if data.is_empty() || data.len() > 8 * 1024 * 1024 {
        return None;
    }
    let (ext, _) = cover_ext_and_mime(pic.mime_type());
    if fs::create_dir_all(cover_dir).is_err() {
        return None;
    }
    // Content-hash deduplication: tracks sharing identical album artwork reuse a single cached file!
    let hash = hash_bytes_hex16(data);
    let out_path = cover_dir.join(format!("cov_{hash}.{ext}"));
    if !out_path.exists() {
        if fs::write(&out_path, data).is_err() {
            return None;
        }
    }
    Some(out_path.to_string_lossy().to_string())
}

pub fn read_local_track(path: &Path, cover_dir: &Path) -> Result<Track, String> {
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let track_id = make_local_track_id(&canonical);
    let format = canonical
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    let (fallback_title, fallback_artist) = parse_filename_fallback(&canonical);

    let mut title = fallback_title;
    let mut artist = fallback_artist;
    let mut album = String::new();
    let mut duration = 0.0;
    let mut bitrate = None;
    let mut cover_path = None;

    if let Ok(probe) = Probe::open(&canonical) {
        if let Ok(tagged) = probe.read() {
            let props = tagged.properties();
            duration = props.duration().as_secs_f64();
            bitrate = props.audio_bitrate();

            if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
                if let Some(t) = tag.title() {
                    let s = t.trim();
                    if !s.is_empty() {
                        title = s.to_string();
                    }
                }
                if let Some(a) = tag.artist() {
                    let s = a.trim();
                    if !s.is_empty() {
                        artist = s.to_string();
                    }
                }
                if let Some(al) = tag.album() {
                    album = al.trim().to_string();
                }
            }
            cover_path = extract_cover_if_present(&tagged, &track_id, cover_dir);
        }
    }

    let sibling_lrc: PathBuf = canonical.with_extension("lrc");
    let lyric_path = if sibling_lrc.exists() {
        Some(sibling_lrc.to_string_lossy().to_string())
    } else {
        None
    };

    Ok(Track {
        id: track_id,
        title,
        artist,
        album,
        duration,
        format,
        bitrate,
        source_type: "local".to_string(),
        local_path: Some(canonical.to_string_lossy().to_string()),
        source_id: None,
        source_track_id: None,
        cover_path,
        cover_url: None,
        lyric_path,
        is_favorite: false,
        play_count: 0,
        added_at: now_ms(),
    })
}

pub fn scan_paths_into_db<F>(
    paths: &[PathBuf],
    folder_label: &str,
    db: &Database,
    cover_dir: &Path,
    mut on_progress: F,
) -> Result<ScanResult, String>
where
    F: FnMut(ScanProgressEvent),
{
    let total = paths.len();
    let mut processed = 0usize;
    let mut added_or_updated = 0usize;
    let mut failed_files = 0usize;
    let mut batch: Vec<Track> = Vec::with_capacity(32);
    let mut last_emit = Instant::now();

    on_progress(ScanProgressEvent {
        phase: "scanning".to_string(),
        processed: 0,
        total,
        added: 0,
        failed: 0,
        current_file: String::new(),
        done: false,
    });

    for path in paths {
        processed += 1;
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();

        match read_local_track(path, cover_dir) {
            Ok(track) => batch.push(track),
            Err(_) => failed_files += 1,
        }

        if batch.len() >= 25 {
            let committed = db.upsert_tracks_batch(&batch)?;
            added_or_updated += committed;
            failed_files += batch.len().saturating_sub(committed);
            batch.clear();
        }

        if processed == total || processed <= 3 || last_emit.elapsed().as_millis() >= 60 {
            last_emit = Instant::now();
            on_progress(ScanProgressEvent {
                phase: "scanning".to_string(),
                processed,
                total,
                added: added_or_updated + batch.len(),
                failed: failed_files,
                current_file: file_name,
                done: false,
            });
        }
    }

    if !batch.is_empty() {
        let committed = db.upsert_tracks_batch(&batch)?;
        added_or_updated += committed;
        failed_files += batch.len().saturating_sub(committed);
    }

    on_progress(ScanProgressEvent {
        phase: "done".to_string(),
        processed: total,
        total,
        added: added_or_updated,
        failed: failed_files,
        current_file: String::new(),
        done: true,
    });

    Ok(ScanResult {
        scanned_files: total,
        added_or_updated,
        failed_files,
        folder: folder_label.to_string(),
    })
}

pub fn scan_folder_into_db<F>(
    folder: &Path,
    db: &Database,
    cover_dir: &Path,
    mut on_progress: F,
) -> Result<ScanResult, String>
where
    F: FnMut(ScanProgressEvent),
{
    if !folder.exists() {
        return Err(format!("目录不存在: {}", folder.display()));
    }

    on_progress(ScanProgressEvent {
        phase: "collecting".to_string(),
        processed: 0,
        total: 0,
        added: 0,
        failed: 0,
        current_file: folder.to_string_lossy().to_string(),
        done: false,
    });

    let mut files: Vec<PathBuf> = Vec::new();
    let mut last_emit = Instant::now();
    for entry in WalkDir::new(folder).follow_links(true).into_iter().flatten() {
        let path = entry.path();
        if path.is_file() && is_supported_audio(path) {
            files.push(path.to_path_buf());
            if last_emit.elapsed().as_millis() >= 100 {
                last_emit = Instant::now();
                on_progress(ScanProgressEvent {
                    phase: "collecting".to_string(),
                    processed: 0,
                    total: files.len(),
                    added: 0,
                    failed: 0,
                    current_file: path
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_string(),
                    done: false,
                });
            }
        }
    }

    scan_paths_into_db(
        &files,
        &folder.to_string_lossy(),
        db,
        cover_dir,
        on_progress,
    )
}

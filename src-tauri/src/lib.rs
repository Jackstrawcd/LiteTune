mod audio_proxy;
mod db;
mod downloader;
mod http_bridge;
mod models;
mod scanner;

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use base64::Engine;
use tauri::{AppHandle, Emitter, Manager, State};
#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

use crate::audio_proxy::{
    prune_dir_lru_sync, start_audio_proxy, COVER_CACHE_MAX_BYTES, COVER_CACHE_MAX_FILES,
    IMAGE_CACHE_MAX_BYTES, IMAGE_CACHE_MAX_FILES,
};
use crate::db::{now_ms, Database};
use crate::downloader::download_track_to_disk;
use crate::http_bridge::{execute_http_request, HttpRequestPayload, HttpResponsePayload};
use crate::models::{
    DownloadProgressEvent, DownloadStorageStats, ImportPlaylistResult, Playlist, PluginRecord,
    PluginSubscription, ScanResult, ServerInfo, Track,
};
use crate::scanner::{read_local_track, scan_folder_into_db, scan_paths_into_db};

#[cfg(desktop)]
static ALLOW_QUIT: AtomicBool = AtomicBool::new(false);

pub struct AppState {
    pub db: Arc<Database>,
    pub app_data_dir: PathBuf,
    pub cover_dir: PathBuf,
    pub image_cache_dir: PathBuf,
    pub default_download_dir: PathBuf,
    pub server_info: ServerInfo,
    pub http_client: reqwest::Client,
}

#[tauri::command]
fn get_server_info(state: State<'_, AppState>) -> ServerInfo {
    state.server_info.clone()
}

#[tauri::command]
async fn http_request(
    state: State<'_, AppState>,
    payload: HttpRequestPayload,
) -> Result<HttpResponsePayload, String> {
    execute_http_request(&state.http_client, payload).await
}

#[tauri::command]
async fn read_text_file(file_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs::read_to_string(&file_path).map_err(|e| format!("读取文件失败: {e}"))
    })
    .await
    .map_err(|e| format!("后台任务失败: {e}"))?
}

#[tauri::command]
async fn read_file_bytes_base64(
    file_path: String,
    max_bytes: Option<usize>,
) -> Result<String, String> {
    let limit = max_bytes.unwrap_or(20 * 1024 * 1024).min(24 * 1024 * 1024);
    tauri::async_runtime::spawn_blocking(move || {
        let meta = fs::metadata(&file_path).map_err(|e| format!("无法访问文件: {e}"))?;
        if meta.len() as usize > limit {
            return Err(format!(
                "文件超过限制（当前 {:.1} MB，上限 {:.0} MB）",
                meta.len() as f64 / (1024.0 * 1024.0),
                limit as f64 / (1024.0 * 1024.0)
            ));
        }
        let bytes = fs::read(&file_path).map_err(|e| format!("读取文件失败: {e}"))?;
        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
    })
    .await
    .map_err(|e| format!("后台任务失败: {e}"))?
}

#[tauri::command]
async fn scan_local_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    folder: String,
) -> Result<ScanResult, String> {
    let db = Arc::clone(&state.db);
    let cover_dir = state.cover_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        scan_folder_into_db(Path::new(&folder), &db, &cover_dir, |evt| {
            let _ = app.emit("scan-progress", &evt);
        })
    })
    .await
    .map_err(|e| format!("后台扫描线程异常: {e}"))?
}

#[tauri::command]
async fn import_local_files(
    app: AppHandle,
    state: State<'_, AppState>,
    files: Vec<String>,
) -> Result<ScanResult, String> {
    let db = Arc::clone(&state.db);
    let cover_dir = state.cover_dir.clone();
    let paths: Vec<PathBuf> = files.into_iter().map(PathBuf::from).collect();
    tauri::async_runtime::spawn_blocking(move || {
        scan_paths_into_db(&paths, "选定文件", &db, &cover_dir, |evt| {
            let _ = app.emit("scan-progress", &evt);
        })
    })
    .await
    .map_err(|e| format!("后台导入线程异常: {e}"))?
}

#[tauri::command]
async fn upsert_track(state: State<'_, AppState>, track: Track) -> Result<Track, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let mut t = track;
        if t.added_at == 0 {
            t.added_at = now_ms();
        }
        db.upsert_track(&t)?;
        Ok(t)
    })
    .await
    .map_err(|e| format!("后台任务异常: {e}"))?
}

#[tauri::command]
async fn save_tracks_as_playlist(
    state: State<'_, AppState>,
    name: String,
    description: Option<String>,
    tracks: Vec<Track>,
) -> Result<Playlist, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let pl = db.create_playlist(&name, description.as_deref().unwrap_or(""))?;
        let now = now_ms();
        let normalized: Vec<Track> = tracks
            .into_iter()
            .map(|mut t| {
                if t.added_at == 0 {
                    t.added_at = now;
                }
                t
            })
            .collect();
        db.upsert_tracks_batch(&normalized)?;
        for t in &normalized {
            db.add_track_to_playlist(&pl.id, &t.id)?;
        }
        let updated = db
            .get_playlists()?
            .into_iter()
            .find(|p| p.id == pl.id)
            .unwrap_or(pl);
        Ok(updated)
    })
    .await
    .map_err(|e| format!("保存歌单线程异常: {e}"))?
}

#[tauri::command]
async fn get_tracks(
    state: State<'_, AppState>,
    favorites_only: Option<bool>,
    query: Option<String>,
) -> Result<Vec<Track>, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.get_tracks(favorites_only.unwrap_or(false), query.as_deref())
    })
    .await
    .map_err(|e| format!("查询曲库线程异常: {e}"))?
}

#[tauri::command]
async fn toggle_favorite(state: State<'_, AppState>, track_id: String) -> Result<bool, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.toggle_favorite(&track_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn toggle_favorite_track(state: State<'_, AppState>, track: Track) -> Result<bool, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        if db.get_track_by_id(&track.id)?.is_none() {
            let mut t = track.clone();
            t.is_favorite = true;
            if t.added_at == 0 {
                t.added_at = now_ms();
            }
            db.upsert_track(&t)?;
            return Ok(true);
        }
        db.toggle_favorite(&track.id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn record_play(state: State<'_, AppState>, track_id: String) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let _ = db.increment_play_count(&track_id);
    })
    .await;
    Ok(())
}

#[tauri::command]
async fn record_play_track(state: State<'_, AppState>, track: Track) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let _ = db.record_play_track(&track);
    })
    .await;
    Ok(())
}

#[tauri::command]
async fn get_recent_tracks(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<Track>, String> {
    let db = Arc::clone(&state.db);
    let lim = limit.unwrap_or(100);
    tauri::async_runtime::spawn_blocking(move || db.get_recent_tracks(lim))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_most_played_tracks(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<Track>, String> {
    let db = Arc::clone(&state.db);
    let lim = limit.unwrap_or(100);
    tauri::async_runtime::spawn_blocking(move || db.get_most_played_tracks(lim))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn clear_recent_history(state: State<'_, AppState>) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.clear_recent_history())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn delete_track(state: State<'_, AppState>, track_id: String) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.delete_track(&track_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_playlists(state: State<'_, AppState>) -> Result<Vec<Playlist>, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.get_playlists())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn create_playlist(
    state: State<'_, AppState>,
    name: String,
    description: Option<String>,
) -> Result<Playlist, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.create_playlist(&name, description.as_deref().unwrap_or(""))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn rename_playlist(
    state: State<'_, AppState>,
    playlist_id: String,
    name: String,
) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.rename_playlist(&playlist_id, &name))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn delete_playlist(state: State<'_, AppState>, playlist_id: String) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.delete_playlist(&playlist_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_playlist_tracks(
    state: State<'_, AppState>,
    playlist_id: String,
) -> Result<Vec<Track>, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.get_playlist_tracks(&playlist_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn add_track_to_playlist(
    state: State<'_, AppState>,
    playlist_id: String,
    track_id: String,
) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.add_track_to_playlist(&playlist_id, &track_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn remove_track_from_playlist(
    state: State<'_, AppState>,
    playlist_id: String,
    track_id: String,
) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.remove_track_from_playlist(&playlist_id, &track_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn export_playlist_file(
    state: State<'_, AppState>,
    playlist_id: String,
    target_path: String,
    format: String,
) -> Result<String, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let data = db.export_playlist_data(&playlist_id)?;
        let content = match format.to_lowercase().as_str() {
            "m3u" | "m3u8" => {
                let mut out = String::from("#EXTM3U\n");
                for t in &data.tracks {
                    let secs = t.duration.round() as i64;
                    out.push_str(&format!("#EXTINF:{secs},{} - {}\n", t.artist, t.title));
                    if let Some(lp) = &t.local_path {
                        out.push_str(&format!("{lp}\n"));
                    } else {
                        out.push_str(&format!("# online: {} - {}\n", t.artist, t.title));
                    }
                }
                out
            }
            _ => serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?,
        };
        fs::write(&target_path, content).map_err(|e| format!("写入导出文件失败: {e}"))?;
        Ok(target_path)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn import_playlist_file(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<ImportPlaylistResult, String> {
    let db = Arc::clone(&state.db);
    let cover_dir = state.cover_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&file_path);
        let raw = fs::read_to_string(path).map_err(|e| format!("读取歌单文件失败: {e}"))?;
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();

        if ext == "json" {
            return db.import_playlist_json(&raw);
        }

        let playlist_name = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("导入歌单")
            .to_string();
        let playlist = db.create_playlist(&playlist_name, "从 M3U 导入")?;
        let base_dir = path.parent().unwrap_or_else(|| Path::new("."));

        let mut matched_local = 0usize;
        let mut imported_total = 0usize;
        let mut tracks_to_add = Vec::new();

        for line in raw.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            let candidate = Path::new(trimmed);
            let resolved = if candidate.is_absolute() {
                candidate.to_path_buf()
            } else {
                base_dir.join(candidate)
            };
            if resolved.exists() && resolved.is_file() {
                if let Ok(track) = read_local_track(&resolved, &cover_dir) {
                    tracks_to_add.push(track);
                }
            }
        }

        if !tracks_to_add.is_empty() {
            db.upsert_tracks_batch(&tracks_to_add)?;
            for t in &tracks_to_add {
                if db.add_track_to_playlist(&playlist.id, &t.id).is_ok() {
                    matched_local += 1;
                    imported_total += 1;
                }
            }
        }

        let final_playlist = db
            .get_playlists()?
            .into_iter()
            .find(|p| p.id == playlist.id)
            .unwrap_or(playlist);

        Ok(ImportPlaylistResult {
            playlist: final_playlist,
            matched_local,
            imported_total,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_setting(state: State<'_, AppState>, key: String) -> Result<Option<String>, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.get_setting(&key))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_setting(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.set_setting(&key, &value))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_custom_background(
    state: State<'_, AppState>,
    base64_data: String,
    ext: String,
) -> Result<String, String> {
    let db = Arc::clone(&state.db);
    let data_dir = state.app_data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let safe_ext = match ext.to_lowercase().as_str() {
            "png" => "png",
            "webp" => "webp",
            "gif" => "gif",
            _ => "jpg",
        };
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(base64_data.trim())
            .map_err(|e| format!("图片解码失败: {e}"))?;
        if bytes.is_empty() {
            return Err("图片内容为空".to_string());
        }
        fs::create_dir_all(&data_dir).map_err(|e| format!("创建目录失败: {e}"))?;

        // Clean up any previous custom_bg.* file
        if let Ok(Some(old_path)) = db.get_setting("custom_bg_path") {
            if !old_path.is_empty() {
                let _ = fs::remove_file(old_path);
            }
        }

        let target = data_dir.join(format!("custom_bg.{safe_ext}"));
        fs::write(&target, &bytes).map_err(|e| format!("保存背景图失败: {e}"))?;
        let target_str = target.to_string_lossy().to_string();
        let ver = now_ms().to_string();
        db.set_setting("custom_bg_path", &target_str)?;
        db.set_setting("custom_bg_version", &ver)?;
        Ok(ver)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn clear_custom_background(state: State<'_, AppState>) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(Some(old_path)) = db.get_setting("custom_bg_path") {
            if !old_path.is_empty() {
                let _ = fs::remove_file(old_path);
            }
        }
        db.set_setting("custom_bg_path", "")?;
        db.set_setting("custom_bg_version", "")?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---- Plugin & Subscription Commands ----

#[tauri::command]
async fn get_plugin_subscriptions(
    state: State<'_, AppState>,
) -> Result<Vec<PluginSubscription>, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.get_plugin_subscriptions())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn add_plugin_subscription(
    state: State<'_, AppState>,
    name: String,
    url: String,
) -> Result<PluginSubscription, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.add_plugin_subscription(&name, &url))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn touch_subscription_updated(
    state: State<'_, AppState>,
    subscription_id: String,
) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.touch_subscription_updated(&subscription_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn delete_plugin_subscription(
    state: State<'_, AppState>,
    subscription_id: String,
) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.delete_plugin_subscription(&subscription_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_plugins(state: State<'_, AppState>) -> Result<Vec<PluginRecord>, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.get_plugins())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn upsert_plugin(state: State<'_, AppState>, plugin: PluginRecord) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let mut p = plugin;
        if p.updated_at == 0 {
            p.updated_at = now_ms();
        }
        db.upsert_plugin(&p)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_plugin_enabled(
    state: State<'_, AppState>,
    plugin_id: String,
    enabled: bool,
) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.set_plugin_enabled(&plugin_id, enabled))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_plugin_priority(
    state: State<'_, AppState>,
    plugin_id: String,
    priority: i64,
) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.set_plugin_priority(&plugin_id, priority))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn delete_plugin(state: State<'_, AppState>, plugin_id: String) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.delete_plugin(&plugin_id))
        .await
        .map_err(|e| e.to_string())?
}

// ---- Offline Download Commands ----

#[tauri::command]
async fn get_download_dir(state: State<'_, AppState>) -> Result<String, String> {
    let db = Arc::clone(&state.db);
    let default_dir = state.default_download_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(Some(custom)) = db.get_setting("download_dir") {
            if !custom.trim().is_empty() {
                return Ok(custom);
            }
        }
        Ok(default_dir.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_download_dir(state: State<'_, AppState>, folder: String) -> Result<String, String> {
    let trimmed = folder.trim().to_string();
    if trimmed.is_empty() {
        return Err("下载目录不能为空".to_string());
    }
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        fs::create_dir_all(&trimmed).map_err(|e| format!("无法访问目录: {e}"))?;
        db.set_setting("download_dir", &trimmed)?;
        Ok(trimmed)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn download_track_audio(
    app: AppHandle,
    state: State<'_, AppState>,
    track: Track,
    audio_url: String,
    headers: Option<HashMap<String, String>>,
    lyric_text: Option<String>,
) -> Result<Track, String> {
    let db = Arc::clone(&state.db);
    let default_dir = state.default_download_dir.clone();
    let custom_dir = tauri::async_runtime::spawn_blocking({
        let db = Arc::clone(&db);
        move || db.get_setting("download_dir")
    })
    .await
    .ok()
    .and_then(|r| r.ok())
    .flatten()
    .filter(|s| !s.trim().is_empty());

    let download_dir = custom_dir.map(PathBuf::from).unwrap_or(default_dir);
    let track_id = track.id.clone();
    let title = track.title.clone();

    let app_for_cb = app.clone();
    let res = download_track_to_disk(
        &state.http_client,
        db,
        &download_dir,
        track,
        &audio_url,
        headers,
        lyric_text,
        move |evt| {
            let _ = app_for_cb.emit("download-progress", &evt);
        },
    )
    .await;

    if let Err(ref err) = res {
        let _ = app.emit(
            "download-progress",
            &DownloadProgressEvent {
                track_id,
                title,
                downloaded_bytes: 0,
                total_bytes: 0,
                percent: 0,
                status: "error".to_string(),
                error: Some(err.clone()),
                saved_path: None,
            },
        );
    }

    res
}

#[tauri::command]
async fn get_downloaded_tracks(state: State<'_, AppState>) -> Result<Vec<Track>, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || db.get_downloaded_tracks())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn remove_downloaded_file(
    state: State<'_, AppState>,
    track_id: String,
    delete_disk_file: bool,
) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(old_path) = db.clear_track_download(&track_id)? {
            if delete_disk_file {
                let p = Path::new(&old_path);
                let _ = fs::remove_file(p);
                let lrc = p.with_extension("lrc");
                if lrc.exists() {
                    let _ = fs::remove_file(lrc);
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn dir_size_bytes(dir: &Path) -> u64 {
    if !dir.exists() {
        return 0;
    }
    walkdir::WalkDir::new(dir)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok())
        .map(|m| m.len())
        .sum()
}

#[tauri::command]
async fn get_download_storage_stats(
    state: State<'_, AppState>,
) -> Result<DownloadStorageStats, String> {
    let db = Arc::clone(&state.db);
    let cover_dir = state.cover_dir.clone();
    let image_cache_dir = state.image_cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let tracks = db.get_downloaded_tracks()?;
        let mut total_bytes: u64 = 0;
        let mut file_count: usize = 0;
        for t in tracks {
            if let Some(ref p_str) = t.local_path {
                let p = Path::new(p_str);
                if let Ok(meta) = fs::metadata(p) {
                    total_bytes += meta.len();
                    file_count += 1;
                }
                let lrc = p.with_extension("lrc");
                if let Ok(meta) = fs::metadata(lrc) {
                    total_bytes += meta.len();
                }
            }
        }
        let cover_cache_bytes = dir_size_bytes(&cover_dir) + dir_size_bytes(&image_cache_dir);
        Ok(DownloadStorageStats {
            file_count,
            total_bytes,
            cover_cache_bytes,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn clear_image_cache(state: State<'_, AppState>) -> Result<u64, String> {
    let image_cache_dir = state.image_cache_dir.clone();
    let cover_dir = state.cover_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut freed: u64 = 0;
        for dir in [&image_cache_dir, &cover_dir] {
            if dir.exists() {
                if let Ok(entries) = fs::read_dir(dir) {
                    for entry in entries.flatten() {
                        let path = entry.path();
                        if let Ok(meta) = entry.metadata() {
                            if meta.is_file() {
                                let len = meta.len();
                                if fs::remove_file(&path).is_ok() {
                                    freed += len;
                                }
                            }
                        }
                    }
                }
            }
        }
        Ok(freed)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn clear_all_downloads(state: State<'_, AppState>) -> Result<usize, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let tracks = db.get_downloaded_tracks()?;
        let mut removed = 0usize;
        for t in tracks {
            if let Some(old_path) = db.clear_track_download(&t.id)? {
                let p = Path::new(&old_path);
                let _ = fs::remove_file(p);
                let lrc = p.with_extension("lrc");
                if lrc.exists() {
                    let _ = fs::remove_file(lrc);
                }
                removed += 1;
            }
        }
        Ok(removed)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn toggle_floating_lyrics(app: AppHandle) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        if let Some(win) = app.get_webview_window("floating-lyrics") {
            let _ = win.close();
            return Ok(false);
        }
        let builder = WebviewWindowBuilder::new(
            &app,
            "floating-lyrics",
            WebviewUrl::App("index.html?window=floating-lyrics".into()),
        )
        .title("LiteTune音乐 迷你歌词")
        .inner_size(640.0, 92.0)
        .min_inner_size(340.0, 76.0)
        .resizable(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(true);

        builder
            .build()
            .map_err(|e| format!("创建桌面迷你歌词窗口失败: {e}"))?;
        Ok(true)
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(false)
    }
}

#[tauri::command]
fn is_floating_lyrics_open(app: AppHandle) -> bool {
    #[cfg(desktop)]
    {
        app.get_webview_window("floating-lyrics").is_some()
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        false
    }
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct FloatingLyricPayload {
    title: String,
    artist: String,
    line: String,
    next_line: String,
    is_playing: bool,
}

#[tauri::command]
fn emit_floating_lyric_state(app: AppHandle, payload: FloatingLyricPayload) -> Result<(), String> {
    let _ = app.emit("floating-lyric-state", &payload);
    Ok(())
}

#[tauri::command]
fn send_floating_lyric_cmd(app: AppHandle, cmd: String) -> Result<(), String> {
    let _ = app.emit("tray-action", &cmd);
    Ok(())
}

#[cfg(desktop)]
fn setup_desktop_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let show_item = MenuItem::with_id(app, "show", "显示 LiteTune音乐 主窗口", true, None::<&str>)?;
    let play_item = MenuItem::with_id(app, "toggle-play", "播放 / 暂停", true, None::<&str>)?;
    let prev_item = MenuItem::with_id(app, "prev", "上一曲", true, None::<&str>)?;
    let next_item = MenuItem::with_id(app, "next", "下一曲", true, None::<&str>)?;
    let lyrics_item = MenuItem::with_id(app, "toggle-lyrics", "桌面迷你歌词", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出 LiteTune音乐", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &show_item,
            &sep,
            &play_item,
            &prev_item,
            &next_item,
            &lyrics_item,
            &sep,
            &quit_item,
        ],
    )?;

    let mut tray_builder = TrayIconBuilder::with_id("litetune-tray")
        .menu(&menu)
        .tooltip("LiteTune音乐 · 无广告音乐播放器")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            "toggle-play" => {
                let _ = app.emit("tray-action", "toggle-play");
            }
            "prev" => {
                let _ = app.emit("tray-action", "prev");
            }
            "next" => {
                let _ = app.emit("tray-action", "next");
            }
            "toggle-lyrics" => {
                let _ = toggle_floating_lyrics(app.clone());
            }
            "quit" => {
                ALLOW_QUIT.store(true, Ordering::SeqCst);
                if let Some(fwin) = app.get_webview_window("floating-lyrics") {
                    let _ = fwin.close();
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
        });

    if let Some(icon) = app.default_window_icon() {
        tray_builder = tray_builder.icon(icon.clone());
    }
    let _ = tray_builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Failed to resolve app_data_dir: {e}"))?;
            let cache_dir = app
                .path()
                .app_cache_dir()
                .unwrap_or_else(|_| app_data_dir.join("cache"));
            let cover_dir = cache_dir.join("covers");
            let image_cache_dir = cache_dir.join("images");
            let default_download_dir = app
                .path()
                .audio_dir()
                .map(|d| d.join("LiteTune"))
                .unwrap_or_else(|_| app_data_dir.join("downloads"));
            let db_path = app_data_dir.join("litetune.db");

            let db = Arc::new(Database::open(&db_path)?);
            let proxy = start_audio_proxy(
                Arc::clone(&db),
                cover_dir.clone(),
                image_cache_dir.clone(),
            )?;

            // Background startup cache cap enforcement (auto-cleans legacy bloated cover dirs)
            {
                let cdir = cover_dir.clone();
                let idir = image_cache_dir.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    prune_dir_lru_sync(&cdir, COVER_CACHE_MAX_FILES, COVER_CACHE_MAX_BYTES);
                    prune_dir_lru_sync(&idir, IMAGE_CACHE_MAX_FILES, IMAGE_CACHE_MAX_BYTES);
                });
            }
            let http_client = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::limited(5))
                .build()
                .unwrap_or_else(|_| reqwest::Client::new());

            app.manage(AppState {
                db,
                app_data_dir,
                cover_dir,
                image_cache_dir,
                default_download_dir,
                server_info: ServerInfo {
                    base_url: proxy.base_url,
                    token: proxy.token,
                },
                http_client,
            });

            #[cfg(desktop)]
            {
                let _ = setup_desktop_tray(app.handle());
            }

            Ok(())
        });

    #[cfg(desktop)]
    let builder = builder.on_window_event(|window, event| {
        if window.label() == "main" {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if !ALLOW_QUIT.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        }
    });

    let app = builder
        .invoke_handler(tauri::generate_handler![
            get_server_info,
            http_request,
            read_text_file,
            read_file_bytes_base64,
            scan_local_folder,
            import_local_files,
            upsert_track,
            save_tracks_as_playlist,
            get_tracks,
            toggle_favorite,
            toggle_favorite_track,
            record_play,
            record_play_track,
            get_recent_tracks,
            get_most_played_tracks,
            clear_recent_history,
            delete_track,
            get_playlists,
            create_playlist,
            rename_playlist,
            delete_playlist,
            get_playlist_tracks,
            add_track_to_playlist,
            remove_track_from_playlist,
            export_playlist_file,
            import_playlist_file,
            get_setting,
            set_setting,
            save_custom_background,
            clear_custom_background,
            get_plugin_subscriptions,
            add_plugin_subscription,
            touch_subscription_updated,
            delete_plugin_subscription,
            get_plugins,
            upsert_plugin,
            set_plugin_enabled,
            set_plugin_priority,
            delete_plugin,
            get_download_dir,
            set_download_dir,
            download_track_audio,
            get_downloaded_tracks,
            remove_downloaded_file,
            get_download_storage_stats,
            clear_image_cache,
            clear_all_downloads,
            toggle_floating_lyrics,
            is_floating_lyrics_open,
            emit_floating_lyric_state,
            send_floating_lyric_cmd,
        ])
        .build(tauri::generate_context!())
        .expect("error while building LiteTune");

    app.run(|_app_handle, _event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } = _event
        {
            if let Some(win) = _app_handle.get_webview_window("main") {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }
    });
}

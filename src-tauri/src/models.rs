use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: f64,
    pub format: String,
    pub bitrate: Option<u32>,
    pub source_type: String, // "local" | "downloaded" | "online"
    pub local_path: Option<String>,
    pub source_id: Option<String>,
    pub source_track_id: Option<String>,
    pub cover_path: Option<String>,
    pub cover_url: Option<String>,
    pub lyric_path: Option<String>,
    pub is_favorite: bool,
    pub play_count: i64,
    pub added_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub description: String,
    pub cover_path: Option<String>,
    pub is_system: bool,
    pub track_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub scanned_files: usize,
    pub added_or_updated: usize,
    pub failed_files: usize,
    pub folder: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgressEvent {
    pub phase: String, // "collecting" | "scanning" | "saving" | "done"
    pub processed: usize,
    pub total: usize,
    pub added: usize,
    pub failed: usize,
    pub current_file: String,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    pub base_url: String,
    pub token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistExport {
    pub format_version: u32,
    pub exported_at: i64,
    pub playlist_name: String,
    pub description: String,
    pub tracks: Vec<ExportedTrack>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportedTrack {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: f64,
    pub local_path: Option<String>,
    pub source_type: String,
    pub source_id: Option<String>,
    pub source_track_id: Option<String>,
    pub cover_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPlaylistResult {
    pub playlist: Playlist,
    pub matched_local: usize,
    pub imported_total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginSubscription {
    pub id: String,
    pub name: String,
    pub url: String,
    pub enabled: bool,
    pub last_updated: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginRecord {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub source_url: Option<String>,
    pub subscription_id: Option<String>,
    pub code: String,
    pub enabled: bool,
    pub priority: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgressEvent {
    pub track_id: String,
    pub title: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
    pub status: String, // "downloading" | "done" | "error"
    pub error: Option<String>,
    pub saved_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadStorageStats {
    pub file_count: usize,
    pub total_bytes: u64,
    pub cover_cache_bytes: u64,
}

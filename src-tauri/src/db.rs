use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::models::{
    ExportedTrack, ImportPlaylistResult, Playlist, PlaylistExport, PluginRecord,
    PluginSubscription, Track,
};

const MAX_RECENT_HISTORY: i64 = 100;
const MAX_TOP_HISTORY: i64 = 100;

pub struct Database {
    conn: Mutex<Connection>,
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("Failed to create db dir: {e}"))?;
        }
        let conn = Connection::open(path).map_err(|e| format!("Failed to open sqlite: {e}"))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS tracks (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                artist TEXT NOT NULL DEFAULT '未知歌手',
                album TEXT NOT NULL DEFAULT '',
                duration REAL NOT NULL DEFAULT 0,
                format TEXT NOT NULL DEFAULT '',
                bitrate INTEGER,
                source_type TEXT NOT NULL DEFAULT 'local',
                local_path TEXT UNIQUE,
                source_id TEXT,
                source_track_id TEXT,
                cover_path TEXT,
                cover_url TEXT,
                lyric_path TEXT,
                is_favorite INTEGER NOT NULL DEFAULT 0,
                play_count INTEGER NOT NULL DEFAULT 0,
                added_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS playlists (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                cover_path TEXT,
                is_system INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS playlist_tracks (
                playlist_id TEXT NOT NULL,
                track_id TEXT NOT NULL,
                position INTEGER NOT NULL DEFAULT 0,
                added_at INTEGER NOT NULL,
                PRIMARY KEY (playlist_id, track_id),
                FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
                FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS plugin_subscriptions (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                url TEXT NOT NULL UNIQUE,
                enabled INTEGER NOT NULL DEFAULT 1,
                last_updated INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS plugins (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                version TEXT NOT NULL DEFAULT '0.0.0',
                author TEXT NOT NULL DEFAULT '',
                source_url TEXT,
                subscription_id TEXT,
                code TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                priority INTEGER NOT NULL DEFAULT 100,
                updated_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_tracks_fav ON tracks(is_favorite);
            CREATE INDEX IF NOT EXISTS idx_tracks_added ON tracks(added_at DESC);
            CREATE INDEX IF NOT EXISTS idx_pt_playlist ON playlist_tracks(playlist_id, position);
            ",
        )
        .map_err(|e| format!("Failed to initialize schema: {e}"))?;

        // Idempotent migration: track play history timestamp
        let _ = conn.execute(
            "ALTER TABLE tracks ADD COLUMN last_played_at INTEGER NOT NULL DEFAULT 0",
            [],
        );
        let _ = conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_tracks_last_played ON tracks(last_played_at DESC)",
            [],
        );

        Self::prune_history_conn(&conn);

        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    /// Enforces hard upper bounds on recent play history and prunes orphaned transient online tracks
    /// so SQLite stays lightweight and fast over long-term usage.
    fn prune_history_conn(conn: &Connection) {
        let _ = conn.execute(
            "UPDATE tracks
             SET last_played_at = 0
             WHERE last_played_at > 0
               AND id NOT IN (
                   SELECT id FROM tracks
                   WHERE last_played_at > 0
                   ORDER BY last_played_at DESC
                   LIMIT ?1
               )",
            params![MAX_RECENT_HISTORY],
        );

        // Delete transient online tracks that are neither favorited, downloaded, in any playlist,
        // in recent history, nor in the top-played list.
        let _ = conn.execute(
            "DELETE FROM tracks
             WHERE source_type = 'online'
               AND is_favorite = 0
               AND local_path IS NULL
               AND last_played_at = 0
               AND id NOT IN (SELECT track_id FROM playlist_tracks)
               AND id NOT IN (
                   SELECT id FROM tracks
                   WHERE play_count > 0
                   ORDER BY play_count DESC, last_played_at DESC
                   LIMIT ?1
               )",
            params![MAX_TOP_HISTORY],
        );
    }

    fn row_to_track(row: &rusqlite::Row<'_>) -> rusqlite::Result<Track> {
        Ok(Track {
            id: row.get(0)?,
            title: row.get(1)?,
            artist: row.get(2)?,
            album: row.get(3)?,
            duration: row.get(4)?,
            format: row.get(5)?,
            bitrate: row.get(6)?,
            source_type: row.get(7)?,
            local_path: row.get(8)?,
            source_id: row.get(9)?,
            source_track_id: row.get(10)?,
            cover_path: row.get(11)?,
            cover_url: row.get(12)?,
            lyric_path: row.get(13)?,
            is_favorite: row.get::<_, i64>(14)? != 0,
            play_count: row.get(15)?,
            added_at: row.get(16)?,
        })
    }

    pub fn upsert_track(&self, track: &Track) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "
            INSERT INTO tracks (
                id, title, artist, album, duration, format, bitrate,
                source_type, local_path, source_id, source_track_id,
                cover_path, cover_url, lyric_path, is_favorite, play_count, added_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                ?8, ?9, ?10, ?11,
                ?12, ?13, ?14, ?15, ?16, ?17
            )
            ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                artist = excluded.artist,
                album = excluded.album,
                duration = excluded.duration,
                format = excluded.format,
                bitrate = excluded.bitrate,
                local_path = COALESCE(excluded.local_path, tracks.local_path),
                cover_path = COALESCE(excluded.cover_path, tracks.cover_path),
                cover_url = COALESCE(excluded.cover_url, tracks.cover_url),
                lyric_path = COALESCE(excluded.lyric_path, tracks.lyric_path)
            ",
            params![
                track.id,
                track.title,
                track.artist,
                track.album,
                track.duration,
                track.format,
                track.bitrate,
                track.source_type,
                track.local_path,
                track.source_id,
                track.source_track_id,
                track.cover_path,
                track.cover_url,
                track.lyric_path,
                if track.is_favorite { 1 } else { 0 },
                track.play_count,
                track.added_at,
            ],
        )
        .map_err(|e| format!("Failed to upsert track: {e}"))?;
        Ok(())
    }

    pub fn upsert_tracks_batch(&self, tracks: &[Track]) -> Result<usize, String> {
        if tracks.is_empty() {
            return Ok(0);
        }
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to begin transaction: {e}"))?;
        let mut ok_count = 0usize;
        {
            let mut stmt = tx
                .prepare_cached(
                    "
                    INSERT INTO tracks (
                        id, title, artist, album, duration, format, bitrate,
                        source_type, local_path, source_id, source_track_id,
                        cover_path, cover_url, lyric_path, is_favorite, play_count, added_at
                    ) VALUES (
                        ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                        ?8, ?9, ?10, ?11,
                        ?12, ?13, ?14, ?15, ?16, ?17
                    )
                    ON CONFLICT(id) DO UPDATE SET
                        title = excluded.title,
                        artist = excluded.artist,
                        album = excluded.album,
                        duration = excluded.duration,
                        format = excluded.format,
                        bitrate = excluded.bitrate,
                        local_path = COALESCE(excluded.local_path, tracks.local_path),
                        cover_path = COALESCE(excluded.cover_path, tracks.cover_path),
                        cover_url = COALESCE(excluded.cover_url, tracks.cover_url),
                        lyric_path = COALESCE(excluded.lyric_path, tracks.lyric_path)
                    ",
                )
                .map_err(|e| format!("Failed to prepare batch upsert: {e}"))?;

            for track in tracks {
                if stmt
                    .execute(params![
                        track.id,
                        track.title,
                        track.artist,
                        track.album,
                        track.duration,
                        track.format,
                        track.bitrate,
                        track.source_type,
                        track.local_path,
                        track.source_id,
                        track.source_track_id,
                        track.cover_path,
                        track.cover_url,
                        track.lyric_path,
                        if track.is_favorite { 1 } else { 0 },
                        track.play_count,
                        track.added_at,
                    ])
                    .is_ok()
                {
                    ok_count += 1;
                }
            }
        }
        tx.commit()
            .map_err(|e| format!("Failed to commit batch upsert: {e}"))?;
        Ok(ok_count)
    }

    pub fn get_tracks(&self, favorites_only: bool, query: Option<&str>) -> Result<Vec<Track>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut sql = String::from(
            "SELECT id, title, artist, album, duration, format, bitrate,
                    source_type, local_path, source_id, source_track_id,
                    cover_path, cover_url, lyric_path, is_favorite, play_count, added_at
             FROM tracks WHERE 1=1",
        );
        if favorites_only {
            sql.push_str(" AND is_favorite = 1");
        } else {
            // Keep library clean: exclude casual online play-history entries unless local/downloaded/favorited
            sql.push_str(" AND (source_type != 'online' OR is_favorite = 1)");
        }
        let pattern = query
            .map(|q| q.trim())
            .filter(|q| !q.is_empty())
            .map(|q| format!("%{}%", q.to_lowercase()));

        if pattern.is_some() {
            sql.push_str(
                " AND (LOWER(title) LIKE ?1 OR LOWER(artist) LIKE ?1 OR LOWER(album) LIKE ?1)",
            );
        }
        sql.push_str(" ORDER BY added_at DESC, title ASC");

        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = if let Some(pat) = pattern {
            stmt.query_map(params![pat], Self::row_to_track)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        } else {
            stmt.query_map([], Self::row_to_track)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };
        Ok(rows)
    }

    pub fn get_track_by_id(&self, track_id: &str) -> Result<Option<Track>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT id, title, artist, album, duration, format, bitrate,
                    source_type, local_path, source_id, source_track_id,
                    cover_path, cover_url, lyric_path, is_favorite, play_count, added_at
             FROM tracks WHERE id = ?1",
            params![track_id],
            Self::row_to_track,
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn toggle_favorite(&self, track_id: &str) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let current: i64 = conn
            .query_row(
                "SELECT is_favorite FROM tracks WHERE id = ?1",
                params![track_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Track not found: {e}"))?;
        let next = if current == 0 { 1 } else { 0 };
        conn.execute(
            "UPDATE tracks SET is_favorite = ?1 WHERE id = ?2",
            params![next, track_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(next != 0)
    }

    pub fn increment_play_count(&self, track_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = now_ms();
        conn.execute(
            "UPDATE tracks SET play_count = play_count + 1, last_played_at = ?1 WHERE id = ?2",
            params![now, track_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn record_play_track(&self, track: &Track) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = now_ms();
        let added = if track.added_at > 0 { track.added_at } else { now };
        conn.execute(
            "
            INSERT INTO tracks (
                id, title, artist, album, duration, format, bitrate,
                source_type, local_path, source_id, source_track_id,
                cover_path, cover_url, lyric_path, is_favorite, play_count, added_at, last_played_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                ?8, ?9, ?10, ?11,
                ?12, ?13, ?14, ?15, 1, ?16, ?17
            )
            ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                artist = excluded.artist,
                album = excluded.album,
                duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE tracks.duration END,
                cover_url = COALESCE(excluded.cover_url, tracks.cover_url),
                play_count = tracks.play_count + 1,
                last_played_at = excluded.last_played_at
            ",
            params![
                track.id,
                track.title,
                track.artist,
                track.album,
                track.duration,
                track.format,
                track.bitrate,
                track.source_type,
                track.local_path,
                track.source_id,
                track.source_track_id,
                track.cover_path,
                track.cover_url,
                track.lyric_path,
                if track.is_favorite { 1 } else { 0 },
                added,
                now,
            ],
        )
        .map_err(|e| format!("Failed to record play track: {e}"))?;
        Self::prune_history_conn(&conn);
        Ok(())
    }

    pub fn get_recent_tracks(&self, limit: i64) -> Result<Vec<Track>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, title, artist, album, duration, format, bitrate,
                        source_type, local_path, source_id, source_track_id,
                        cover_path, cover_url, lyric_path, is_favorite, play_count, added_at
                 FROM tracks
                 WHERE last_played_at > 0
                 ORDER BY last_played_at DESC
                 LIMIT ?1",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![limit.max(1)], Self::row_to_track)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn get_most_played_tracks(&self, limit: i64) -> Result<Vec<Track>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, title, artist, album, duration, format, bitrate,
                        source_type, local_path, source_id, source_track_id,
                        cover_path, cover_url, lyric_path, is_favorite, play_count, added_at
                 FROM tracks
                 WHERE play_count > 0
                 ORDER BY play_count DESC, last_played_at DESC
                 LIMIT ?1",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![limit.max(1)], Self::row_to_track)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn clear_recent_history(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("UPDATE tracks SET last_played_at = 0", [])
            .map_err(|e| e.to_string())?;
        Self::prune_history_conn(&conn);
        Ok(())
    }

    pub fn delete_track(&self, track_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM tracks WHERE id = ?1", params![track_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn mark_track_downloaded(&self, track: &Track) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "
            INSERT INTO tracks (
                id, title, artist, album, duration, format, bitrate,
                source_type, local_path, source_id, source_track_id,
                cover_path, cover_url, lyric_path, is_favorite, play_count, added_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                'downloaded', ?8, ?9, ?10,
                ?11, ?12, ?13, ?14, ?15, ?16
            )
            ON CONFLICT(id) DO UPDATE SET
                source_type = 'downloaded',
                local_path = excluded.local_path,
                format = excluded.format,
                lyric_path = COALESCE(excluded.lyric_path, tracks.lyric_path)
            ",
            params![
                track.id,
                track.title,
                track.artist,
                track.album,
                track.duration,
                track.format,
                track.bitrate,
                track.local_path,
                track.source_id,
                track.source_track_id,
                track.cover_path,
                track.cover_url,
                track.lyric_path,
                if track.is_favorite { 1 } else { 0 },
                track.play_count,
                track.added_at,
            ],
        )
        .map_err(|e| format!("Failed to mark track downloaded: {e}"))?;
        Ok(())
    }

    pub fn get_downloaded_tracks(&self) -> Result<Vec<Track>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, title, artist, album, duration, format, bitrate,
                        source_type, local_path, source_id, source_track_id,
                        cover_path, cover_url, lyric_path, is_favorite, play_count, added_at
                 FROM tracks
                 WHERE source_type = 'downloaded' AND local_path IS NOT NULL
                 ORDER BY added_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], Self::row_to_track)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn clear_track_download(&self, track_id: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let old_path: Option<String> = conn
            .query_row(
                "SELECT local_path FROM tracks WHERE id = ?1",
                params![track_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .flatten();

        conn.execute(
            "UPDATE tracks SET local_path = NULL, source_type = 'online' WHERE id = ?1 AND source_type = 'downloaded'",
            params![track_id],
        )
        .map_err(|e| e.to_string())?;

        Ok(old_path)
    }

    pub fn get_playlists(&self) -> Result<Vec<Playlist>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT p.id, p.name, p.description, p.cover_path, p.is_system,
                        COUNT(pt.track_id) AS track_count, p.created_at, p.updated_at
                 FROM playlists p
                 LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
                 GROUP BY p.id
                 ORDER BY p.is_system DESC, p.updated_at DESC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                Ok(Playlist {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    description: row.get(2)?,
                    cover_path: row.get(3)?,
                    is_system: row.get::<_, i64>(4)? != 0,
                    track_count: row.get(5)?,
                    created_at: row.get(6)?,
                    updated_at: row.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn create_playlist(&self, name: &str, description: &str) -> Result<Playlist, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("歌单名称不能为空".to_string());
        }
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO playlists (id, name, description, is_system, created_at, updated_at)
             VALUES (?1, ?2, ?3, 0, ?4, ?4)",
            params![id, trimmed, description.trim(), ts],
        )
        .map_err(|e| format!("Failed to create playlist: {e}"))?;

        Ok(Playlist {
            id,
            name: trimmed.to_string(),
            description: description.trim().to_string(),
            cover_path: None,
            is_system: false,
            track_count: 0,
            created_at: ts,
            updated_at: ts,
        })
    }

    pub fn rename_playlist(&self, playlist_id: &str, name: &str) -> Result<(), String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("歌单名称不能为空".to_string());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE playlists SET name = ?1, updated_at = ?2 WHERE id = ?3",
            params![trimmed, now_ms(), playlist_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_playlist(&self, playlist_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM playlists WHERE id = ?1", params![playlist_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_playlist_tracks(&self, playlist_id: &str) -> Result<Vec<Track>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT t.id, t.title, t.artist, t.album, t.duration, t.format, t.bitrate,
                        t.source_type, t.local_path, t.source_id, t.source_track_id,
                        t.cover_path, t.cover_url, t.lyric_path, t.is_favorite, t.play_count, t.added_at
                 FROM tracks t
                 INNER JOIN playlist_tracks pt ON pt.track_id = t.id
                 WHERE pt.playlist_id = ?1
                 ORDER BY pt.position ASC, pt.added_at ASC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(params![playlist_id], Self::row_to_track)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn add_track_to_playlist(&self, playlist_id: &str, track_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let next_pos: i64 = conn
            .query_row(
                "SELECT COALESCE(MAX(position), -1) + 1 FROM playlist_tracks WHERE playlist_id = ?1",
                params![playlist_id],
                |row| row.get(0),
            )
            .unwrap_or(0);
        let ts = now_ms();
        conn.execute(
            "INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![playlist_id, track_id, next_pos, ts],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE playlists SET updated_at = ?1 WHERE id = ?2",
            params![ts, playlist_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn remove_track_from_playlist(&self, playlist_id: &str, track_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "DELETE FROM playlist_tracks WHERE playlist_id = ?1 AND track_id = ?2",
            params![playlist_id, track_id],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE playlists SET updated_at = ?1 WHERE id = ?2",
            params![now_ms(), playlist_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn export_playlist_data(&self, playlist_id: &str) -> Result<PlaylistExport, String> {
        let (name, description) = {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            conn.query_row(
                "SELECT name, description FROM playlists WHERE id = ?1",
                params![playlist_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .map_err(|e| format!("歌单不存在: {e}"))?
        };

        let tracks = self.get_playlist_tracks(playlist_id)?;
        Ok(PlaylistExport {
            format_version: 1,
            exported_at: now_ms(),
            playlist_name: name,
            description,
            tracks: tracks
                .into_iter()
                .map(|t| ExportedTrack {
                    title: t.title,
                    artist: t.artist,
                    album: t.album,
                    duration: t.duration,
                    local_path: t.local_path,
                    source_type: t.source_type,
                    source_id: t.source_id,
                    source_track_id: t.source_track_id,
                    cover_url: t.cover_url,
                })
                .collect(),
        })
    }

    pub fn import_playlist_json(&self, raw_json: &str) -> Result<ImportPlaylistResult, String> {
        let data: PlaylistExport =
            serde_json::from_str(raw_json).map_err(|e| format!("JSON 歌单格式无效: {e}"))?;
        let playlist = self.create_playlist(&data.playlist_name, &data.description)?;
        let mut matched_local = 0usize;
        let mut imported_total = 0usize;

        for item in data.tracks {
            let existing_id = self.find_matching_track_id(
                item.local_path.as_deref(),
                &item.title,
                &item.artist,
            )?;

            let track_id = if let Some(id) = existing_id {
                matched_local += 1;
                id
            } else {
                let id = format!("imp_{}", Uuid::new_v4());
                let track = Track {
                    id: id.clone(),
                    title: item.title,
                    artist: item.artist,
                    album: item.album,
                    duration: item.duration,
                    format: "ref".to_string(),
                    bitrate: None,
                    source_type: item.source_type,
                    local_path: item.local_path.filter(|p| Path::new(p).exists()),
                    source_id: item.source_id,
                    source_track_id: item.source_track_id,
                    cover_path: None,
                    cover_url: item.cover_url,
                    lyric_path: None,
                    is_favorite: false,
                    play_count: 0,
                    added_at: now_ms(),
                };
                self.upsert_track(&track)?;
                id
            };
            self.add_track_to_playlist(&playlist.id, &track_id)?;
            imported_total += 1;
        }

        let updated_playlists = self.get_playlists()?;
        let final_playlist = updated_playlists
            .into_iter()
            .find(|p| p.id == playlist.id)
            .unwrap_or(playlist);

        Ok(ImportPlaylistResult {
            playlist: final_playlist,
            matched_local,
            imported_total,
        })
    }

    pub fn find_matching_track_id(
        &self,
        local_path: Option<&str>,
        title: &str,
        artist: &str,
    ) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if let Some(lp) = local_path {
            if let Some(id) = conn
                .query_row(
                    "SELECT id FROM tracks WHERE local_path = ?1 LIMIT 1",
                    params![lp],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| e.to_string())?
            {
                return Ok(Some(id));
            }
        }
        conn.query_row(
            "SELECT id FROM tracks WHERE LOWER(title) = LOWER(?1) AND LOWER(artist) = LOWER(?2) LIMIT 1",
            params![title.trim(), artist.trim()],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![key],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ---- Plugin Subscriptions ----

    pub fn get_plugin_subscriptions(&self) -> Result<Vec<PluginSubscription>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, url, enabled, last_updated
                 FROM plugin_subscriptions
                 ORDER BY last_updated DESC, name ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(PluginSubscription {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    url: row.get(2)?,
                    enabled: row.get::<_, i64>(3)? != 0,
                    last_updated: row.get(4)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn add_plugin_subscription(&self, name: &str, url: &str) -> Result<PluginSubscription, String> {
        let trimmed_url = url.trim();
        if trimmed_url.is_empty() {
            return Err("订阅 URL 不能为空".to_string());
        }
        let trimmed_name = if name.trim().is_empty() {
            "GitHub 插件订阅"
        } else {
            name.trim()
        };
        let id = Uuid::new_v4().to_string();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO plugin_subscriptions (id, name, url, enabled, last_updated)
             VALUES (?1, ?2, ?3, 1, 0)
             ON CONFLICT(url) DO UPDATE SET name = excluded.name, enabled = 1",
            params![id, trimmed_name, trimmed_url],
        )
        .map_err(|e| format!("保存订阅失败: {e}"))?;

        conn.query_row(
            "SELECT id, name, url, enabled, last_updated FROM plugin_subscriptions WHERE url = ?1",
            params![trimmed_url],
            |row| {
                Ok(PluginSubscription {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    url: row.get(2)?,
                    enabled: row.get::<_, i64>(3)? != 0,
                    last_updated: row.get(4)?,
                })
            },
        )
        .map_err(|e| e.to_string())
    }

    pub fn touch_subscription_updated(&self, subscription_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE plugin_subscriptions SET last_updated = ?1 WHERE id = ?2",
            params![now_ms(), subscription_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_plugin_subscription(&self, subscription_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "DELETE FROM plugin_subscriptions WHERE id = ?1",
            params![subscription_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ---- Plugins ----

    pub fn get_plugins(&self) -> Result<Vec<PluginRecord>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, version, author, source_url, subscription_id, code, enabled, priority, updated_at
                 FROM plugins
                 ORDER BY priority ASC, updated_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(PluginRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    version: row.get(2)?,
                    author: row.get(3)?,
                    source_url: row.get(4)?,
                    subscription_id: row.get(5)?,
                    code: row.get(6)?,
                    enabled: row.get::<_, i64>(7)? != 0,
                    priority: row.get(8)?,
                    updated_at: row.get(9)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn upsert_plugin(&self, plugin: &PluginRecord) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO plugins (
                id, name, version, author, source_url, subscription_id, code, enabled, priority, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                version = excluded.version,
                author = excluded.author,
                source_url = COALESCE(excluded.source_url, plugins.source_url),
                subscription_id = COALESCE(excluded.subscription_id, plugins.subscription_id),
                code = excluded.code,
                updated_at = excluded.updated_at",
            params![
                plugin.id,
                plugin.name,
                plugin.version,
                plugin.author,
                plugin.source_url,
                plugin.subscription_id,
                plugin.code,
                if plugin.enabled { 1 } else { 0 },
                plugin.priority,
                plugin.updated_at,
            ],
        )
        .map_err(|e| format!("保存插件失败: {e}"))?;
        Ok(())
    }

    pub fn set_plugin_enabled(&self, plugin_id: &str, enabled: bool) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE plugins SET enabled = ?1 WHERE id = ?2",
            params![if enabled { 1 } else { 0 }, plugin_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn set_plugin_priority(&self, plugin_id: &str, priority: i64) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE plugins SET priority = ?1 WHERE id = ?2",
            params![priority, plugin_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_plugin(&self, plugin_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM plugins WHERE id = ?1", params![plugin_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use tokio::io::{AsyncSeekExt, AsyncWriteExt, SeekFrom};
use tokio::sync::Semaphore;

use crate::db::{now_ms, Database};
use crate::models::{DownloadProgressEvent, Track};

const SEGMENT_THRESHOLD_BYTES: u64 = 4 * 1024 * 1024; // Files >= 4 MiB use parallel chunked download
const SEGMENT_SIZE_BYTES: u64 = 2 * 1024 * 1024; // 2 MiB per segment
const MAX_SEGMENT_CONCURRENCY: usize = 4;

fn sanitize_filename(input: &str) -> String {
    let cleaned: String = input
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "untitled".to_string()
    } else {
        trimmed.chars().take(96).collect()
    }
}

fn infer_audio_ext(url: &str, content_type: Option<&str>) -> &'static str {
    if let Some(ct) = content_type {
        let lower = ct.to_lowercase();
        if lower.contains("flac") {
            return "flac";
        }
        if lower.contains("mp4") || lower.contains("m4a") || lower.contains("aac") {
            return "m4a";
        }
        if lower.contains("ogg") {
            return "ogg";
        }
        if lower.contains("wav") {
            return "wav";
        }
        if lower.contains("mpeg") || lower.contains("mp3") {
            return "mp3";
        }
    }

    let path_part = url.split('?').next().unwrap_or(url).to_lowercase();
    if path_part.ends_with(".m4s") {
        return "m4a";
    }
    for ext in ["flac", "m4a", "mp3", "ogg", "wav", "aac", "opus"] {
        if path_part.ends_with(&format!(".{ext}")) {
            return ext;
        }
    }
    "mp3"
}

fn build_header_map(headers: Option<&HashMap<String, String>>) -> HeaderMap {
    let mut header_map = HeaderMap::new();
    let mut has_ua = false;
    if let Some(hdrs) = headers {
        for (k, v) in hdrs {
            if k.eq_ignore_ascii_case("user-agent") {
                has_ua = true;
            }
            if let (Ok(name), Ok(val)) = (
                HeaderName::from_bytes(k.as_bytes()),
                HeaderValue::from_str(v),
            ) {
                header_map.insert(name, val);
            }
        }
    }
    if !has_ua {
        header_map.insert(
            reqwest::header::USER_AGENT,
            HeaderValue::from_static(
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
            ),
        );
    }
    header_map
}

fn parse_total_from_content_range(cr: &str) -> Option<u64> {
    let (_, total_str) = cr.rsplit_once('/')?;
    total_str.trim().parse::<u64>().ok()
}

async fn download_segmented(
    client: &reqwest::Client,
    url: &str,
    headers: &HeaderMap,
    part_path: &Path,
    total_bytes: u64,
    track_id: &str,
    title: &str,
    on_progress: Arc<dyn Fn(DownloadProgressEvent) + Send + Sync>,
) -> Result<(), String> {
    // Pre-allocate target file size
    {
        let file = tokio::fs::File::create(part_path)
            .await
            .map_err(|e| format!("创建临时下载文件失败: {e}"))?;
        file.set_len(total_bytes)
            .await
            .map_err(|e| format!("预分配文件空间失败: {e}"))?;
    }

    let downloaded = Arc::new(AtomicU64::new(0));
    let sem = Arc::new(Semaphore::new(MAX_SEGMENT_CONCURRENCY));
    let mut handles = Vec::new();
    let mut offset: u64 = 0;

    while offset < total_bytes {
        let start = offset;
        let end = (start + SEGMENT_SIZE_BYTES - 1).min(total_bytes - 1);
        offset = end + 1;

        let permit = Arc::clone(&sem)
            .acquire_owned()
            .await
            .map_err(|e| format!("并发调度失败: {e}"))?;
        let client_c = client.clone();
        let url_c = url.to_string();
        let headers_c = headers.clone();
        let part_c = part_path.to_path_buf();
        let downloaded_c = Arc::clone(&downloaded);
        let track_id_c = track_id.to_string();
        let title_c = title.to_string();
        let cb_c = Arc::clone(&on_progress);

        handles.push(tokio::spawn(async move {
            let _permit = permit;
            let mut last_err = String::new();
            for _attempt in 0..3 {
                let req = client_c
                    .get(&url_c)
                    .headers(headers_c.clone())
                    .header("Range", format!("bytes={start}-{end}"))
                    .timeout(Duration::from_secs(90));

                match req.send().await {
                    Ok(resp) if resp.status().is_success() => {
                        match resp.bytes().await {
                            Ok(bytes) => {
                                let mut f = tokio::fs::OpenOptions::new()
                                    .write(true)
                                    .open(&part_c)
                                    .await
                                    .map_err(|e| format!("写入分片失败: {e}"))?;
                                f.seek(SeekFrom::Start(start))
                                    .await
                                    .map_err(|e| format!("定位分片失败: {e}"))?;
                                f.write_all(&bytes)
                                    .await
                                    .map_err(|e| format!("保存分片失败: {e}"))?;

                                let prev = downloaded_c.fetch_add(bytes.len() as u64, Ordering::Relaxed);
                                let now_done = prev + bytes.len() as u64;
                                let percent = ((now_done * 100) / total_bytes).min(99) as u8;
                                cb_c(DownloadProgressEvent {
                                    track_id: track_id_c.clone(),
                                    title: title_c.clone(),
                                    downloaded_bytes: now_done,
                                    total_bytes,
                                    percent,
                                    status: "downloading".to_string(),
                                    error: None,
                                    saved_path: None,
                                });
                                return Ok::<(), String>(());
                            }
                            Err(e) => last_err = format!("分片数据读取失败: {e}"),
                        }
                    }
                    Ok(resp) => last_err = format!("分片 HTTP {}", resp.status().as_u16()),
                    Err(e) => last_err = format!("分片请求失败: {e}"),
                }
            }
            Err(last_err)
        }));
    }

    for h in handles {
        let res = h.await.map_err(|e| format!("分片线程异常: {e}"))?;
        res?;
    }
    Ok(())
}

pub async fn download_track_to_disk<F>(
    client: &reqwest::Client,
    db: Arc<Database>,
    download_dir: &Path,
    mut track: Track,
    audio_url: &str,
    headers: Option<HashMap<String, String>>,
    lyric_text: Option<String>,
    on_progress: F,
) -> Result<Track, String>
where
    F: Fn(DownloadProgressEvent) + Send + Sync + 'static,
{
    tokio::fs::create_dir_all(download_dir)
        .await
        .map_err(|e| format!("无法创建下载目录: {e}"))?;

    let cb: Arc<dyn Fn(DownloadProgressEvent) + Send + Sync> = Arc::new(on_progress);
    cb(DownloadProgressEvent {
        track_id: track.id.clone(),
        title: track.title.clone(),
        downloaded_bytes: 0,
        total_bytes: 0,
        percent: 0,
        status: "downloading".to_string(),
        error: None,
        saved_path: None,
    });

    let header_map = build_header_map(headers.as_ref());

    // Probe file size & Range support with tiny 1-byte Range GET (works even when HEAD returns 404)
    let probe_resp = client
        .get(audio_url)
        .headers(header_map.clone())
        .header("Range", "bytes=0-0")
        .timeout(Duration::from_secs(20))
        .send()
        .await;

    let mut probed_total: u64 = 0;
    let mut supports_range = false;
    let mut probed_ct: Option<String> = None;

    if let Ok(pr) = probe_resp {
        probed_ct = pr
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());
        if pr.status().as_u16() == 206 {
            if let Some(cr) = pr.headers().get("content-range").and_then(|v| v.to_str().ok()) {
                if let Some(tot) = parse_total_from_content_range(cr) {
                    probed_total = tot;
                    supports_range = true;
                }
            }
        }
    }

    let ext = infer_audio_ext(audio_url, probed_ct.as_deref());
    let base_name = if track.artist.is_empty() || track.artist == "未知歌手" {
        sanitize_filename(&track.title)
    } else {
        sanitize_filename(&format!("{} - {}", track.artist, track.title))
    };

    let final_path: PathBuf = download_dir.join(format!("{base_name}.{ext}"));
    let part_path: PathBuf = download_dir.join(format!("{base_name}.{ext}.part"));

    let final_size: u64;

    if supports_range && probed_total >= SEGMENT_THRESHOLD_BYTES {
        // Large file (>= 4 MiB): 4-way parallel 2 MiB chunked download!
        if let Err(e) = download_segmented(
            client,
            audio_url,
            &header_map,
            &part_path,
            probed_total,
            &track.id,
            &track.title,
            Arc::clone(&cb),
        )
        .await
        {
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err(e);
        }
        final_size = probed_total;
    } else {
        // Standard streaming download for smaller tracks or non-Range servers
        let resp = client
            .get(audio_url)
            .headers(header_map)
            .timeout(Duration::from_secs(180))
            .send()
            .await
            .map_err(|e| format!("下载请求失败: {e}"))?;

        if !resp.status().is_success() {
            return Err(format!("下载响应异常: HTTP {}", resp.status().as_u16()));
        }

        let total_bytes = resp.content_length().unwrap_or(probed_total);
        let mut file = tokio::fs::File::create(&part_path)
            .await
            .map_err(|e| format!("创建临时下载文件失败: {e}"))?;

        let mut downloaded_bytes: u64 = 0;
        let mut last_emit = Instant::now();
        let mut stream = resp.bytes_stream();

        while let Some(chunk) = stream.next().await {
            let bytes = match chunk {
                Ok(b) => b,
                Err(e) => {
                    let _ = tokio::fs::remove_file(&part_path).await;
                    return Err(format!("下载数据流中断: {e}"));
                }
            };
            if let Err(e) = file.write_all(&bytes).await {
                let _ = tokio::fs::remove_file(&part_path).await;
                return Err(format!("写入磁盘失败: {e}"));
            }
            downloaded_bytes += bytes.len() as u64;

            if last_emit.elapsed().as_millis() >= 80 {
                last_emit = Instant::now();
                let percent = if total_bytes > 0 {
                    ((downloaded_bytes * 100) / total_bytes).min(99) as u8
                } else {
                    0
                };
                cb(DownloadProgressEvent {
                    track_id: track.id.clone(),
                    title: track.title.clone(),
                    downloaded_bytes,
                    total_bytes,
                    percent,
                    status: "downloading".to_string(),
                    error: None,
                    saved_path: None,
                });
            }
        }

        file.flush()
            .await
            .map_err(|e| format!("刷盘失败: {e}"))?;
        drop(file);
        final_size = downloaded_bytes;
    }

    tokio::fs::rename(&part_path, &final_path)
        .await
        .map_err(|e| format!("保存音频文件失败: {e}"))?;

    let mut lyric_path_opt = track.lyric_path.clone();
    if let Some(lrc) = lyric_text.filter(|s| !s.trim().is_empty()) {
        let lrc_path = final_path.with_extension("lrc");
        if tokio::fs::write(&lrc_path, lrc.as_bytes()).await.is_ok() {
            lyric_path_opt = Some(lrc_path.to_string_lossy().to_string());
        }
    }

    let final_path_str = final_path.to_string_lossy().to_string();
    track.local_path = Some(final_path_str.clone());
    track.source_type = "downloaded".to_string();
    track.format = ext.to_string();
    track.lyric_path = lyric_path_opt;
    if track.added_at == 0 {
        track.added_at = now_ms();
    }

    let track_for_db = track.clone();
    tauri::async_runtime::spawn_blocking(move || db.mark_track_downloaded(&track_for_db))
        .await
        .map_err(|e| format!("更新下载记录失败: {e}"))??;

    cb(DownloadProgressEvent {
        track_id: track.id.clone(),
        title: track.title.clone(),
        downloaded_bytes: final_size,
        total_bytes: final_size,
        percent: 100,
        status: "done".to_string(),
        error: None,
        saved_path: Some(final_path_str),
    });

    Ok(track)
}

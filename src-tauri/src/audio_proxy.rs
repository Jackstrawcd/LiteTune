use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use base64::Engine;
use futures_util::StreamExt;
use tokio::fs::File;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncSeekExt, AsyncWriteExt, BufReader, SeekFrom};
use tokio::net::{TcpListener, TcpStream};
use uuid::Uuid;

use crate::db::Database;
use crate::scanner::extract_cover_bytes_from_file;

/// Prefetch & cache size for rapid startup probe requests (covers even 8-hour Bilibili sidx + first moof/mdat).
const HEAD_PREFETCH_BYTES: u64 = 512 * 1024;
pub const IMAGE_CACHE_MAX_FILES: usize = 300;
pub const IMAGE_CACHE_MAX_BYTES: u64 = 35 * 1024 * 1024;
const IMAGE_CACHE_MAX_SINGLE_BYTES: usize = 4 * 1024 * 1024;
pub const COVER_CACHE_MAX_FILES: usize = 400;
pub const COVER_CACHE_MAX_BYTES: u64 = 50 * 1024 * 1024;

pub struct AudioProxyInfo {
    pub base_url: String,
    pub token: String,
}

#[derive(Clone)]
struct CachedHead {
    bytes: Arc<Vec<u8>>,
    total_size: u64,
    content_type: String,
    cached_at: Instant,
}

type HeadCache = Arc<Mutex<HashMap<String, CachedHead>>>;

#[derive(Clone)]
struct HlsTarget {
    params: HashMap<String, String>,
    created_at: Instant,
}

type HlsStore = Arc<Mutex<HashMap<String, HlsTarget>>>;

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .as_deref()
    {
        Some("mp3") => "audio/mpeg",
        Some("flac") => "audio/flac",
        Some("m4a") | Some("mp4") | Some("m4s") => "audio/mp4",
        Some("wav") => "audio/wav",
        Some("ogg") => "audio/ogg",
        Some("aac") => "audio/aac",
        Some("opus") => "audio/opus",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        _ => "application/octet-stream",
    }
}

fn parse_query(query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let mut parts = pair.splitn(2, '=');
        let k = parts.next().unwrap_or("");
        let v = parts.next().unwrap_or("");
        let dk = urlencoding::decode(k).unwrap_or_default().into_owned();
        let dv = urlencoding::decode(v).unwrap_or_default().into_owned();
        map.insert(dk, dv);
    }
    map
}

fn parse_range(range_header: &str, file_size: u64) -> Option<(u64, u64)> {
    if file_size == 0 {
        return None;
    }
    let range = range_header.strip_prefix("bytes=")?;
    let first = range.split(',').next()?.trim();
    let (start_s, end_s) = first.split_once('-')?;

    if start_s.is_empty() {
        let suffix: u64 = end_s.parse().ok()?;
        let start = file_size.saturating_sub(suffix);
        Some((start, file_size - 1))
    } else {
        let start: u64 = start_s.parse().ok()?;
        if start >= file_size {
            return None;
        }
        let end = if end_s.is_empty() {
            file_size - 1
        } else {
            end_s.parse::<u64>().ok()?.min(file_size - 1)
        };
        if start <= end {
            Some((start, end))
        } else {
            None
        }
    }
}

/// Parses a client `Range: bytes=start-end` header without knowing total size yet.
fn parse_raw_range(range_header: &str) -> Option<(u64, Option<u64>)> {
    let range = range_header.strip_prefix("bytes=")?;
    let first = range.split(',').next()?.trim();
    let (start_s, end_s) = first.split_once('-')?;
    if start_s.is_empty() {
        return None;
    }
    let start: u64 = start_s.parse().ok()?;
    let end = if end_s.is_empty() {
        None
    } else {
        Some(end_s.parse::<u64>().ok()?)
    };
    Some((start, end))
}

fn parse_total_from_content_range(cr: &str) -> Option<u64> {
    let (_, total_str) = cr.rsplit_once('/')?;
    total_str.trim().parse::<u64>().ok()
}

async fn write_simple_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
) {
    let header = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Connection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes()).await;
    let _ = stream.write_all(body).await;
    let _ = stream.flush().await;
}

async fn serve_local_file(
    stream: &mut TcpStream,
    path: &Path,
    method: &str,
    range_header: Option<&str>,
    cache_control: Option<&str>,
) {
    let mut file = match File::open(path).await {
        Ok(f) => f,
        Err(_) => {
            write_simple_response(stream, "404 Not Found", "text/plain", b"File not found").await;
            return;
        }
    };

    let file_size = match file.metadata().await {
        Ok(m) => m.len(),
        Err(_) => {
            write_simple_response(
                stream,
                "500 Internal Server Error",
                "text/plain",
                b"Metadata error",
            )
            .await;
            return;
        }
    };

    let content_type = mime_for_path(path);
    let cache_line = cache_control
        .map(|c| format!("Cache-Control: {c}\r\n"))
        .unwrap_or_default();

    let (status, start, end, content_range_line) = if let Some(rh) = range_header {
        match parse_range(rh, file_size) {
            Some((s, e)) => (
                "206 Partial Content",
                s,
                e,
                format!("Content-Range: bytes {s}-{e}/{file_size}\r\n"),
            ),
            None => {
                let header = format!(
                    "HTTP/1.1 416 Range Not Satisfiable\r\n\
                     Content-Range: bytes */{file_size}\r\n\
                     Access-Control-Allow-Origin: *\r\n\
                     Connection: close\r\n\r\n"
                );
                let _ = stream.write_all(header.as_bytes()).await;
                return;
            }
        }
    } else if file_size == 0 {
        ("200 OK", 0, 0, String::new())
    } else {
        ("200 OK", 0, file_size - 1, String::new())
    };

    let content_length = if file_size == 0 { 0 } else { end - start + 1 };

    let header = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {content_length}\r\n\
         Accept-Ranges: bytes\r\n\
         {content_range_line}\
         {cache_line}\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n\
         Connection: close\r\n\r\n"
    );

    if stream.write_all(header.as_bytes()).await.is_err() {
        return;
    }

    if method == "HEAD" || content_length == 0 {
        let _ = stream.flush().await;
        return;
    }

    if start > 0 && file.seek(SeekFrom::Start(start)).await.is_err() {
        return;
    }

    let mut remaining = content_length;
    let mut buf = vec![0u8; 64 * 1024];
    while remaining > 0 {
        let to_read = (remaining as usize).min(buf.len());
        match file.read(&mut buf[..to_read]).await {
            Ok(0) => break,
            Ok(n) => {
                if stream.write_all(&buf[..n]).await.is_err() {
                    break;
                }
                remaining -= n as u64;
            }
            Err(_) => break,
        }
    }
    let _ = stream.flush().await;
}

fn resolve_remote_content_type(upstream_ct: Option<&str>, url: &str) -> String {
    if let Some(ct) = upstream_ct {
        let lower = ct.to_lowercase();
        if lower.starts_with("audio/") || lower.starts_with("video/") {
            return ct.to_string();
        }
    }
    let path_part = url.split('?').next().unwrap_or(url).to_lowercase();
    if path_part.ends_with(".m4s") || path_part.ends_with(".m4a") || path_part.ends_with(".mp4") {
        return "audio/mp4".to_string();
    }
    if path_part.ends_with(".flac") {
        return "audio/flac".to_string();
    }
    if path_part.ends_with(".ogg") {
        return "audio/ogg".to_string();
    }
    if path_part.ends_with(".wav") {
        return "audio/wav".to_string();
    }
    if path_part.ends_with(".aac") {
        return "audio/aac".to_string();
    }
    if path_part.ends_with(".opus") {
        return "audio/opus".to_string();
    }
    "audio/mpeg".to_string()
}

fn apply_remote_headers(
    mut req: reqwest::RequestBuilder,
    params: &HashMap<String, String>,
) -> reqwest::RequestBuilder {
    let mut has_ua = false;
    if let Some(headers_b64) = params.get("headers").filter(|s| !s.is_empty()) {
        if let Ok(decoded) = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(headers_b64)
            .or_else(|_| base64::engine::general_purpose::STANDARD.decode(headers_b64))
        {
            if let Ok(map) = serde_json::from_slice::<HashMap<String, String>>(&decoded) {
                for (k, v) in map {
                    if k.eq_ignore_ascii_case("user-agent") {
                        has_ua = true;
                    }
                    if !k.eq_ignore_ascii_case("host") && !k.eq_ignore_ascii_case("range") {
                        req = req.header(&k, &v);
                    }
                }
            }
        }
    }
    if let Some(referer) = params.get("referer").filter(|s| !s.is_empty()) {
        req = req.header("Referer", referer);
    }
    if let Some(ua) = params.get("ua").filter(|s| !s.is_empty()) {
        has_ua = true;
        req = req.header("User-Agent", ua);
    }
    if !has_ua {
        req = req.header(
            "User-Agent",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
        );
    }
    req
}

async fn serve_remote_proxy(
    stream: &mut TcpStream,
    client: &reqwest::Client,
    head_cache: &HeadCache,
    method: &str,
    params: &HashMap<String, String>,
    range_header: Option<&str>,
) {
    let Some(url) = params.get("url") else {
        write_simple_response(stream, "400 Bad Request", "text/plain", b"Missing url").await;
        return;
    };

    // Fast-path: check in-memory head cache for startup probes (e.g. bytes=0-1, bytes=0-65535)
    if method == "GET" {
        if let Some((start, maybe_end)) = range_header.and_then(parse_raw_range) {
            let cached = {
                let guard = head_cache.lock().ok();
                guard.and_then(|map| {
                    map.get(url)
                        .filter(|c| c.cached_at.elapsed().as_secs() < 600)
                        .cloned()
                })
            };
            if let Some(c) = cached {
                let cached_len = c.bytes.len() as u64;
                if let Some(req_end) = maybe_end {
                    if start <= req_end && req_end < cached_len {
                        let slice = &c.bytes[start as usize..=req_end as usize];
                        let header = format!(
                            "HTTP/1.1 206 Partial Content\r\n\
                             Content-Type: {}\r\n\
                             Content-Length: {}\r\n\
                             Content-Range: bytes {}-{}/{}\r\n\
                             Accept-Ranges: bytes\r\n\
                             Access-Control-Allow-Origin: *\r\n\
                             Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n\
                             Connection: close\r\n\r\n",
                            c.content_type,
                            slice.len(),
                            start,
                            req_end,
                            c.total_size
                        );
                        if stream.write_all(header.as_bytes()).await.is_ok() {
                            let _ = stream.write_all(slice).await;
                            let _ = stream.flush().await;
                        }
                        return;
                    }
                }
            }
        }
    }

    // Decide upstream Range header:
    // 1. If client sends tiny initial probe (e.g. bytes=0-1), prefetch 256 KiB into head cache
    //    so follow-up probes return in <1ms without extra TLS handshakes.
    // 2. For all other Range requests (including explicit bytes=0-<size-1>), forward verbatim
    //    and stream chunks with TCP_NODELAY + immediate flush() — never truncate explicit ends,
    //    because macOS AVFoundation treats truncated explicit Range responses as MEDIA_ERR (code 4).
    let parsed_range = range_header.and_then(parse_raw_range);
    let mut should_cache_head = false;
    let mut client_small_probe_end: Option<u64> = None;

    let effective_range: Option<String> = match (method, parsed_range) {
        ("GET", Some((0, Some(end)))) if end < 16 * 1024 => {
            should_cache_head = true;
            client_small_probe_end = Some(end);
            Some(format!("bytes=0-{}", HEAD_PREFETCH_BYTES - 1))
        }
        _ => range_header.map(|s| s.to_string()),
    };

    let mut req = if method == "HEAD" {
        client.head(url)
    } else {
        client.get(url)
    };
    req = apply_remote_headers(req, params);
    if let Some(ref rh) = effective_range {
        req = req.header("Range", rh);
    }

    let resp = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            write_simple_response(
                stream,
                "502 Bad Gateway",
                "text/plain",
                format!("Proxy error: {e}").as_bytes(),
            )
            .await;
            return;
        }
    };

    let status_code = resp.status().as_u16();
    let status_reason = resp.status().canonical_reason().unwrap_or("OK");
    let upstream_ct = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok());
    let content_type = resolve_remote_content_type(upstream_ct, url);
    let content_range = resp
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let content_length = resp
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    // Handle prefetched head caching for tiny initial probes (bytes=0-1)
    if should_cache_head && status_code == 206 {
        if let (Some(probe_end), Some(cr)) = (client_small_probe_end, content_range.as_deref()) {
            if let Some(total_size) = parse_total_from_content_range(cr) {
                if let Ok(full_head) = resp.bytes().await {
                    let bytes_vec = full_head.to_vec();
                    let actual_end = probe_end.min(bytes_vec.len().saturating_sub(1) as u64);
                    let slice = &bytes_vec[0..=actual_end as usize];

                    if let Ok(mut map) = head_cache.lock() {
                        if map.len() >= 6 {
                            map.clear();
                        }
                        map.insert(
                            url.clone(),
                            CachedHead {
                                bytes: Arc::new(bytes_vec.clone()),
                                total_size,
                                content_type: content_type.clone(),
                                cached_at: Instant::now(),
                            },
                        );
                    }

                    let header = format!(
                        "HTTP/1.1 206 Partial Content\r\n\
                         Content-Type: {content_type}\r\n\
                         Content-Length: {}\r\n\
                         Content-Range: bytes 0-{actual_end}/{total_size}\r\n\
                         Accept-Ranges: bytes\r\n\
                         Access-Control-Allow-Origin: *\r\n\
                         Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n\
                         Connection: close\r\n\r\n",
                        slice.len()
                    );
                    if stream.write_all(header.as_bytes()).await.is_ok() {
                        let _ = stream.write_all(slice).await;
                        let _ = stream.flush().await;
                    }
                    return;
                }
            }
        }
        write_simple_response(stream, "502 Bad Gateway", "text/plain", b"Head prefetch failed").await;
        return;
    }

    let mut header = format!(
        "HTTP/1.1 {status_code} {status_reason}\r\n\
         Content-Type: {content_type}\r\n\
         Accept-Ranges: bytes\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n\
         Connection: close\r\n"
    );

    if let Some(cl) = content_length {
        header.push_str(&format!("Content-Length: {cl}\r\n"));
    }
    if let Some(cr) = content_range {
        header.push_str(&format!("Content-Range: {cr}\r\n"));
    }
    header.push_str("\r\n");

    if stream.write_all(header.as_bytes()).await.is_err() {
        return;
    }

    if method == "HEAD" {
        let _ = stream.flush().await;
        return;
    }

    let mut body_stream = resp.bytes_stream();
    while let Some(chunk) = body_stream.next().await {
        match chunk {
            Ok(bytes) => {
                if stream.write_all(&bytes).await.is_err() {
                    break;
                }
                let _ = stream.flush().await;
            }
            Err(_) => break,
        }
    }
    let _ = stream.flush().await;
}

struct SidxSegment {
    offset: u64,
    size: u64,
    dur_sec: f64,
}

struct ParsedSidx {
    init_end: u64,
    segments: Vec<SidxSegment>,
}

fn read_u32_be(buf: &[u8], off: usize) -> Option<u32> {
    let slice = buf.get(off..off + 4)?;
    Some(u32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

fn read_u64_be(buf: &[u8], off: usize) -> Option<u64> {
    let slice = buf.get(off..off + 8)?;
    Some(u64::from_be_bytes([
        slice[0], slice[1], slice[2], slice[3], slice[4], slice[5], slice[6], slice[7],
    ]))
}

fn read_u16_be(buf: &[u8], off: usize) -> Option<u16> {
    let slice = buf.get(off..off + 2)?;
    Some(u16::from_be_bytes([slice[0], slice[1]]))
}

/// Parses ISO BMFF (fMP4 / Bilibili DASH `.m4s`) `moov` + `sidx` box into exact byte-range segments.
/// Returns `Err(needed_bytes)` if the `sidx` box extends past `buf.len()`, or `Ok(None)` if not a sidx fMP4.
fn parse_mp4_sidx(buf: &[u8]) -> Result<Option<ParsedSidx>, usize> {
    let mut off: usize = 0;
    let mut init_end: u64 = 0;
    let mut sidx_off: Option<usize> = None;
    let mut sidx_size: usize = 0;

    while off + 8 <= buf.len() {
        let size32 = read_u32_be(buf, off).unwrap_or(0) as u64;
        let box_type = &buf[off + 4..off + 8];
        let size: u64 = if size32 == 1 {
            match read_u64_be(buf, off + 8) {
                Some(s) => s,
                None => break,
            }
        } else {
            size32
        };
        if size < 8 {
            break;
        }
        if box_type == b"moov" {
            init_end = (off as u64).saturating_add(size);
        } else if box_type == b"sidx" {
            let end_needed = off.saturating_add(size as usize);
            if end_needed > buf.len() {
                return Err(end_needed);
            }
            sidx_off = Some(off);
            sidx_size = size as usize;
            break;
        }
        off = off.saturating_add(size as usize);
    }

    let Some(s_off) = sidx_off else {
        return Ok(None);
    };
    if init_end == 0 {
        return Ok(None);
    }

    let s_end = s_off + sidx_size;
    let mut p = s_off + 8;
    if p + 12 > s_end {
        return Ok(None);
    }
    let version = buf[p];
    p += 4; // version + flags
    p += 4; // reference_ID
    let timescale = read_u32_be(buf, p).unwrap_or(0) as f64;
    p += 4;
    if timescale <= 0.0 {
        return Ok(None);
    }

    let first_offset: u64 = if version == 0 {
        if p + 8 > s_end {
            return Ok(None);
        }
        p += 4; // earliest_presentation_time
        let fo = read_u32_be(buf, p).unwrap_or(0) as u64;
        p += 4;
        fo
    } else {
        if p + 16 > s_end {
            return Ok(None);
        }
        p += 8; // earliest_presentation_time
        let fo = read_u64_be(buf, p).unwrap_or(0);
        p += 8;
        fo
    };

    if p + 4 > s_end {
        return Ok(None);
    }
    p += 2; // reserved
    let ref_count = read_u16_be(buf, p).unwrap_or(0) as usize;
    p += 2;

    let mut cur_byte = (s_end as u64).saturating_add(first_offset);
    let mut segments = Vec::with_capacity(ref_count);
    for _ in 0..ref_count {
        if p + 12 > s_end {
            break;
        }
        let w0 = read_u32_be(buf, p).unwrap_or(0);
        let w1 = read_u32_be(buf, p + 4).unwrap_or(0);
        p += 12;
        let ref_size = (w0 & 0x7fff_ffff) as u64;
        let dur_sec = (w1 as f64) / timescale;
        if ref_size > 0 && dur_sec > 0.0 {
            segments.push(SidxSegment {
                offset: cur_byte,
                size: ref_size,
                dur_sec,
            });
        }
        cur_byte = cur_byte.saturating_add(ref_size);
    }

    if segments.is_empty() {
        return Ok(None);
    }

    Ok(Some(ParsedSidx { init_end, segments }))
}

async fn fetch_remote_head_bytes(
    client: &reqwest::Client,
    head_cache: &HeadCache,
    url: &str,
    params: &HashMap<String, String>,
    min_bytes: usize,
) -> Option<Arc<Vec<u8>>> {
    if let Ok(guard) = head_cache.lock() {
        if let Some(c) = guard
            .get(url)
            .filter(|c| c.cached_at.elapsed().as_secs() < 600 && c.bytes.len() >= min_bytes)
        {
            return Some(Arc::clone(&c.bytes));
        }
    }

    let fetch_len = min_bytes.max(HEAD_PREFETCH_BYTES as usize).min(2 * 1024 * 1024);
    let mut req = client.get(url);
    req = apply_remote_headers(req, params);
    req = req.header("Range", format!("bytes=0-{}", fetch_len - 1));

    let resp = req.send().await.ok()?;
    let status = resp.status().as_u16();
    if status != 200 && status != 206 {
        return None;
    }

    let upstream_ct = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok());
    let content_type = resolve_remote_content_type(upstream_ct, url);
    let total_size = resp
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok())
        .and_then(parse_total_from_content_range)
        .or_else(|| {
            resp.headers()
                .get("content-length")
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.parse::<u64>().ok())
        })
        .unwrap_or(0);

    let bytes = resp.bytes().await.ok()?.to_vec();
    let arc_bytes = Arc::new(bytes);

    if total_size > 0 {
        if let Ok(mut map) = head_cache.lock() {
            if map.len() >= 8 {
                map.clear();
            }
            map.insert(
                url.to_string(),
                CachedHead {
                    bytes: Arc::clone(&arc_bytes),
                    total_size,
                    content_type,
                    cached_at: Instant::now(),
                },
            );
        }
    }

    Some(arc_bytes)
}

async fn serve_hls_m3u8(
    stream: &mut TcpStream,
    client: &reqwest::Client,
    head_cache: &HeadCache,
    hls_store: &HlsStore,
    method: &str,
    query_str: &str,
    params: &HashMap<String, String>,
) {
    let Some(url) = params.get("url") else {
        write_simple_response(stream, "400 Bad Request", "text/plain", b"Missing url").await;
        return;
    };

    let mut head_bytes = match fetch_remote_head_bytes(
        client,
        head_cache,
        url,
        params,
        HEAD_PREFETCH_BYTES as usize,
    )
    .await
    {
        Some(b) => b,
        None => {
            write_simple_response(stream, "502 Bad Gateway", "text/plain", b"Failed to probe stream").await;
            return;
        }
    };

    let parsed = match parse_mp4_sidx(&head_bytes) {
        Ok(opt) => opt,
        Err(needed) if needed <= 2 * 1024 * 1024 => {
            if let Some(larger) =
                fetch_remote_head_bytes(client, head_cache, url, params, needed + 65536).await
            {
                head_bytes = larger;
                parse_mp4_sidx(&head_bytes).ok().flatten()
            } else {
                None
            }
        }
        Err(_) => None,
    };

    let Some(sidx) = parsed else {
        // Not a DASH sidx fMP4: redirect seamlessly to raw /stream/remote
        let redirect = format!(
            "HTTP/1.1 302 Found\r\n\
             Location: /stream/remote?{query_str}\r\n\
             Access-Control-Allow-Origin: *\r\n\
             Connection: close\r\n\r\n"
        );
        let _ = stream.write_all(redirect.as_bytes()).await;
        let _ = stream.flush().await;
        return;
    };

    // Store upstream params under a short 12-char session key so every .m3u8 line stays tiny (<60 chars)
    let sid = Uuid::new_v4().simple().to_string()[..12].to_string();
    if let Ok(mut store) = hls_store.lock() {
        store.retain(|_, v| v.created_at.elapsed().as_secs() < 3600);
        if store.len() >= 32 {
            store.clear();
        }
        store.insert(
            sid.clone(),
            HlsTarget {
                params: params.clone(),
                created_at: Instant::now(),
            },
        );
    }

    let token_val = params.get("token").map(|s| s.as_str()).unwrap_or("");
    let seg_uri = format!("/stream/hls/{sid}.m4s?token={token_val}");

    let max_dur = sidx
        .segments
        .iter()
        .map(|s| s.dur_sec)
        .fold(1.0_f64, f64::max)
        .ceil() as u64;

    let mut m3u8 = String::with_capacity(sidx.segments.len() * 84 + 256);
    m3u8.push_str("#EXTM3U\n");
    m3u8.push_str("#EXT-X-VERSION:7\n");
    m3u8.push_str(&format!("#EXT-X-TARGETDURATION:{max_dur}\n"));
    m3u8.push_str("#EXT-X-MEDIA-SEQUENCE:0\n");
    m3u8.push_str("#EXT-X-PLAYLIST-TYPE:VOD\n");
    m3u8.push_str(&format!(
        "#EXT-X-MAP:URI=\"{seg_uri}\",BYTERANGE=\"{}@0\"\n",
        sidx.init_end
    ));
    for seg in &sidx.segments {
        m3u8.push_str(&format!("#EXTINF:{:.3},\n", seg.dur_sec));
        m3u8.push_str(&format!("#EXT-X-BYTERANGE:{}@{}\n", seg.size, seg.offset));
        m3u8.push_str(&seg_uri);
        m3u8.push('\n');
    }
    m3u8.push_str("#EXT-X-ENDLIST\n");

    let header = format!(
        "HTTP/1.1 200 OK\r\n\
         Content-Type: application/vnd.apple.mpegurl\r\n\
         Content-Length: {}\r\n\
         Cache-Control: no-cache\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Expose-Headers: Content-Length, Content-Type\r\n\
         Connection: close\r\n\r\n",
        m3u8.len()
    );
    let _ = stream.write_all(header.as_bytes()).await;
    if method != "HEAD" {
        let _ = stream.write_all(m3u8.as_bytes()).await;
    }
    let _ = stream.flush().await;
}

fn hash_bytes_hex(bytes: &[u8]) -> String {
    // 64-bit FNV-1a deterministic hash (zero extra crate overhead)
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in bytes {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn hash_url_hex(url: &str) -> String {
    hash_bytes_hex(url.as_bytes())
}

fn detect_image_mime(bytes: &[u8]) -> &'static str {
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return "image/jpeg";
    }
    if bytes.len() >= 8 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        return "image/png";
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return "image/webp";
    }
    if bytes.len() >= 6 && (&bytes[0..6] == b"GIF87a" || &bytes[0..6] == b"GIF89a") {
        return "image/gif";
    }
    "image/jpeg"
}

pub fn prune_dir_lru_sync(dir: &Path, max_files: usize, max_bytes: u64) {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    let mut files: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut total_bytes: u64 = 0;
    for entry in entries.flatten() {
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                let len = meta.len();
                let mtime = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
                total_bytes += len;
                files.push((entry.path(), len, mtime));
            }
        }
    }
    if files.len() <= max_files && total_bytes <= max_bytes {
        return;
    }
    // Evict oldest files first until well within limits
    files.sort_by_key(|f| f.2);
    let target_files = (max_files * 8) / 10;
    let target_bytes = (max_bytes * 8) / 10;
    let mut current_files = files.len();
    for (path, len, _) in files {
        if current_files <= target_files && total_bytes <= target_bytes {
            break;
        }
        if std::fs::remove_file(&path).is_ok() {
            current_files = current_files.saturating_sub(1);
            total_bytes = total_bytes.saturating_sub(len);
        }
    }
}

fn prune_image_cache_sync(dir: &Path) {
    prune_dir_lru_sync(dir, IMAGE_CACHE_MAX_FILES, IMAGE_CACHE_MAX_BYTES);
}

async fn write_cached_image_response(
    stream: &mut TcpStream,
    method: &str,
    content_type: &str,
    body: &[u8],
) {
    let header = format!(
        "HTTP/1.1 200 OK\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Cache-Control: public, max-age=604800\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Connection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes()).await;
    if method != "HEAD" {
        let _ = stream.write_all(body).await;
    }
    let _ = stream.flush().await;
}

async fn serve_cached_image(
    stream: &mut TcpStream,
    http_client: &reqwest::Client,
    image_cache_dir: &Path,
    method: &str,
    params: &HashMap<String, String>,
) {
    let raw_url = match params.get("url") {
        Some(u) if u.starts_with("http://") || u.starts_with("https://") => u.clone(),
        _ => {
            write_simple_response(stream, "400 Bad Request", "text/plain", b"Invalid image url")
                .await;
            return;
        }
    };

    let key = hash_url_hex(&raw_url);
    let cache_path = image_cache_dir.join(format!("{key}.img"));

    // Fast disk cache hit
    if let Ok(bytes) = tokio::fs::read(&cache_path).await {
        if !bytes.is_empty() {
            let mime = detect_image_mime(&bytes);
            write_cached_image_response(stream, method, mime, &bytes).await;
            return;
        }
    }

    // Cache miss -> fetch remote without Referer (bypasses Bilibili hotlink protection)
    let resp = match http_client
        .get(&raw_url)
        .timeout(Duration::from_secs(12))
        .header(
            "User-Agent",
            "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
        )
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => {
            write_simple_response(stream, "404 Not Found", "text/plain", b"Image fetch failed")
                .await;
            return;
        }
    };

    let header_ct = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let bytes = match resp.bytes().await {
        Ok(b) if !b.is_empty() && b.len() <= IMAGE_CACHE_MAX_SINGLE_BYTES => b,
        _ => {
            write_simple_response(stream, "404 Not Found", "text/plain", b"Invalid image body")
                .await;
            return;
        }
    };

    let mime = header_ct
        .as_deref()
        .filter(|ct| ct.starts_with("image/"))
        .unwrap_or_else(|| detect_image_mime(&bytes));

    // Persist asynchronously to disk cache with automatic LRU cap
    let dir_clone = image_cache_dir.to_path_buf();
    let path_clone = cache_path.clone();
    let bytes_clone = bytes.to_vec();
    tokio::task::spawn_blocking(move || {
        let _ = std::fs::create_dir_all(&dir_clone);
        let tmp_path = dir_clone.join(format!("{}.tmp", Uuid::new_v4().simple()));
        if std::fs::write(&tmp_path, &bytes_clone).is_ok() {
            let _ = std::fs::rename(&tmp_path, &path_clone);
            prune_image_cache_sync(&dir_clone);
        } else {
            let _ = std::fs::remove_file(&tmp_path);
        }
    });

    write_cached_image_response(stream, method, mime, &bytes).await;
}

async fn handle_connection(
    socket: TcpStream,
    db: Arc<Database>,
    cover_dir: Arc<PathBuf>,
    image_cache_dir: Arc<PathBuf>,
    no_cover_cache: Arc<Mutex<HashSet<String>>>,
    token: Arc<String>,
    http_client: reqwest::Client,
    head_cache: HeadCache,
    hls_store: HlsStore,
) {
    let _ = socket.set_nodelay(true);
    let mut reader = BufReader::new(socket);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).await.unwrap_or(0) == 0 {
        return;
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("GET").to_string();
    let target = parts.next().unwrap_or("/").to_string();

    let mut headers = HashMap::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).await.unwrap_or(0) == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            headers.insert(k.trim().to_lowercase(), v.trim().to_string());
        }
    }

    let mut stream = reader.into_inner();

    if method == "OPTIONS" {
        let req_headers = headers
            .get("access-control-request-headers")
            .map(|s| s.as_str())
            .unwrap_or("Range, Accept, Content-Type, X-Playback-Session-Id");
        let resp = format!(
            "HTTP/1.1 204 No Content\r\n\
             Access-Control-Allow-Origin: *\r\n\
             Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n\
             Access-Control-Allow-Headers: {req_headers}\r\n\
             Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n\
             Access-Control-Max-Age: 86400\r\n\
             Connection: close\r\n\r\n"
        );
        let _ = stream.write_all(resp.as_bytes()).await;
        let _ = stream.flush().await;
        return;
    }

    let (path, query_str) = match target.split_once('?') {
        Some((p, q)) => (p, q),
        None => (target.as_str(), ""),
    };
    let params = parse_query(query_str);

    if params.get("token").map(|s| s.as_str()) != Some(token.as_str()) {
        write_simple_response(&mut stream, "403 Forbidden", "text/plain", b"Forbidden").await;
        return;
    }

    let range_header = headers.get("range").map(|s| s.as_str());

    if let Some(track_id) = path.strip_prefix("/stream/local/") {
        let decoded_id = urlencoding::decode(track_id).unwrap_or_default();
        if let Ok(Some(track)) = db.get_track_by_id(&decoded_id) {
            if let Some(lp) = track.local_path {
                serve_local_file(&mut stream, Path::new(&lp), &method, range_header, None).await;
                return;
            }
        }
        write_simple_response(&mut stream, "404 Not Found", "text/plain", b"Track not found").await;
    } else if let Some(track_id) = path.strip_prefix("/cover/") {
        let decoded_id = urlencoding::decode(track_id).unwrap_or_default().into_owned();
        if let Ok(Some(track)) = db.get_track_by_id(&decoded_id) {
            if let Some(ref cp) = track.cover_path {
                let p = Path::new(cp);
                if p.exists() {
                    serve_local_file(
                        &mut stream,
                        p,
                        &method,
                        range_header,
                        Some("public, max-age=86400"),
                    )
                    .await;
                    return;
                }
            }
            // Lazy on-demand cover extraction if cover cache was cleared
            if let Some(lp) = track.local_path {
                let already_empty = no_cover_cache
                    .lock()
                    .ok()
                    .map(|set| set.contains(&decoded_id))
                    .unwrap_or(false);
                if !already_empty {
                    let lp_buf = PathBuf::from(lp);
                    let cover_dir_clone = (*cover_dir).clone();
                    let extracted = tokio::task::spawn_blocking(move || {
                        let (bytes, ext, mime) = extract_cover_bytes_from_file(&lp_buf)?;
                        let key = hash_bytes_hex(&bytes);
                        let cache_path = cover_dir_clone.join(format!("cov_lazy_{key}.{ext}"));
                        if std::fs::create_dir_all(&cover_dir_clone).is_ok() && !cache_path.exists() {
                            if std::fs::write(&cache_path, &bytes).is_ok() {
                                prune_dir_lru_sync(
                                    &cover_dir_clone,
                                    COVER_CACHE_MAX_FILES,
                                    COVER_CACHE_MAX_BYTES,
                                );
                            }
                        }
                        Some((bytes, mime))
                    })
                    .await
                    .ok()
                    .flatten();

                    if let Some((bytes, mime)) = extracted {
                        write_cached_image_response(&mut stream, &method, mime, &bytes).await;
                        return;
                    } else if let Ok(mut set) = no_cover_cache.lock() {
                        if set.len() > 2000 {
                            set.clear();
                        }
                        set.insert(decoded_id);
                    }
                }
            }
        }
        write_simple_response(&mut stream, "404 Not Found", "text/plain", b"Cover not found").await;
    } else if let Some(track_id) = path.strip_prefix("/lyric/") {
        let decoded_id = urlencoding::decode(track_id).unwrap_or_default();
        if let Ok(Some(track)) = db.get_track_by_id(&decoded_id) {
            if let Some(lp) = track.lyric_path {
                if let Ok(bytes) = tokio::fs::read(&lp).await {
                    write_simple_response(
                        &mut stream,
                        "200 OK",
                        "text/plain; charset=utf-8",
                        &bytes,
                    )
                    .await;
                    return;
                }
            }
        }
        write_simple_response(&mut stream, "404 Not Found", "text/plain", b"").await;
    } else if path == "/bg" {
        if let Ok(Some(bg_path)) = db.get_setting("custom_bg_path") {
            let p = Path::new(&bg_path);
            if !bg_path.is_empty() && p.exists() {
                serve_local_file(
                    &mut stream,
                    p,
                    &method,
                    range_header,
                    Some("public, max-age=86400"),
                )
                .await;
                return;
            }
        }
        write_simple_response(&mut stream, "404 Not Found", "text/plain", b"No custom bg").await;
    } else if path == "/img-cache" {
        serve_cached_image(&mut stream, &http_client, &image_cache_dir, &method, &params).await;
    } else if path == "/stream/remote" {
        serve_remote_proxy(&mut stream, &http_client, &head_cache, &method, &params, range_header)
            .await;
    } else if let Some(rest) = path.strip_prefix("/stream/hls/") {
        let sid = rest.trim_end_matches(".m4s");
        let stored_params = hls_store
            .lock()
            .ok()
            .and_then(|map| map.get(sid).map(|v| v.params.clone()));
        if let Some(sp) = stored_params {
            serve_remote_proxy(&mut stream, &http_client, &head_cache, &method, &sp, range_header)
                .await;
        } else {
            write_simple_response(&mut stream, "404 Not Found", "text/plain", b"HLS session expired").await;
        }
    } else if path == "/hls/remote.m3u8" {
        serve_hls_m3u8(
            &mut stream,
            &http_client,
            &head_cache,
            &hls_store,
            &method,
            query_str,
            &params,
        )
        .await;
    } else {
        write_simple_response(&mut stream, "404 Not Found", "text/plain", b"Not found").await;
    }
}

pub fn start_audio_proxy(
    db: Arc<Database>,
    cover_dir: PathBuf,
    image_cache_dir: PathBuf,
) -> Result<AudioProxyInfo, String> {
    let std_listener = std::net::TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to bind local audio proxy: {e}"))?;
    std_listener
        .set_nonblocking(true)
        .map_err(|e| format!("Failed to set nonblocking: {e}"))?;
    let port = std_listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();
    let token = Uuid::new_v4().simple().to_string();
    let token_arc = Arc::new(token.clone());
    let cover_dir_arc = Arc::new(cover_dir);
    let img_dir_arc = Arc::new(image_cache_dir);
    let no_cover_cache: Arc<Mutex<HashSet<String>>> = Arc::new(Mutex::new(HashSet::new()));
    let head_cache: HeadCache = Arc::new(Mutex::new(HashMap::new()));
    let hls_store: HlsStore = Arc::new(Mutex::new(HashMap::new()));

    tauri::async_runtime::spawn(async move {
        let listener = match TcpListener::from_std(std_listener) {
            Ok(l) => l,
            Err(_) => return,
        };
        let http_client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::limited(5))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        loop {
            match listener.accept().await {
                Ok((socket, _)) => {
                    let db_clone = Arc::clone(&db);
                    let cover_dir_clone = Arc::clone(&cover_dir_arc);
                    let img_dir_clone = Arc::clone(&img_dir_arc);
                    let no_cover_clone = Arc::clone(&no_cover_cache);
                    let token_clone = Arc::clone(&token_arc);
                    let client_clone = http_client.clone();
                    let cache_clone = Arc::clone(&head_cache);
                    let hls_clone = Arc::clone(&hls_store);
                    tokio::spawn(async move {
                        handle_connection(
                            socket,
                            db_clone,
                            cover_dir_clone,
                            img_dir_clone,
                            no_cover_clone,
                            token_clone,
                            client_clone,
                            cache_clone,
                            hls_clone,
                        )
                        .await;
                    });
                }
                Err(_) => break,
            }
        }
    });

    Ok(AudioProxyInfo {
        base_url: format!("http://127.0.0.1:{port}"),
        token,
    })
}

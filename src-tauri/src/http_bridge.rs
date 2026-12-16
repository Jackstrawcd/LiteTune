use std::collections::HashMap;
use std::io::Read;
use std::time::Duration;

use base64::Engine;
use flate2::read::{GzDecoder, ZlibDecoder};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequestPayload {
    pub url: String,
    pub method: Option<String>,
    pub headers: Option<HashMap<String, String>>,
    pub params: Option<HashMap<String, String>>,
    pub body: Option<String>,
    pub response_type: Option<String>, // "text" | "json" | "base64"
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponsePayload {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub data: String,
    pub final_url: String,
}

pub async fn execute_http_request(
    client: &reqwest::Client,
    payload: HttpRequestPayload,
) -> Result<HttpResponsePayload, String> {
    let method_str = payload.method.unwrap_or_else(|| "GET".to_string()).to_uppercase();
    let method = reqwest::Method::from_bytes(method_str.as_bytes())
        .map_err(|e| format!("Invalid HTTP method: {e}"))?;

    let mut req = client.request(method, &payload.url);

    if let Some(timeout) = payload.timeout_ms {
        req = req.timeout(Duration::from_millis(timeout.clamp(1000, 60000)));
    } else {
        req = req.timeout(Duration::from_secs(18));
    }

    if let Some(params) = payload.params {
        let pairs: Vec<(String, String)> = params.into_iter().collect();
        req = req.query(&pairs);
    }

    let mut header_map = HeaderMap::new();
    let mut has_ua = false;
    if let Some(headers) = payload.headers {
        for (k, v) in headers {
            // Strip manual Accept-Encoding so reqwest manages gzip/deflate decompression cleanly
            if k.eq_ignore_ascii_case("accept-encoding") || k.eq_ignore_ascii_case("host") {
                continue;
            }
            if k.eq_ignore_ascii_case("user-agent") {
                has_ua = true;
            }
            if let (Ok(name), Ok(val)) = (
                HeaderName::from_bytes(k.as_bytes()),
                HeaderValue::from_str(&v),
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
    req = req.headers(header_map);

    if let Some(body) = payload.body {
        req = req.body(body);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("网络请求失败 ({}): {e}", payload.url))?;

    let status = resp.status().as_u16();
    let final_url = resp.url().to_string();
    let mut resp_headers = HashMap::new();
    for (k, v) in resp.headers() {
        if let Ok(s) = v.to_str() {
            resp_headers.insert(k.as_str().to_lowercase(), s.to_string());
        }
    }

    let resp_type = payload.response_type.unwrap_or_else(|| "text".to_string());
    let raw_bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取响应体失败: {e}"))?;

    let encoding = resp_headers
        .get("content-encoding")
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    let decoded_bytes: Vec<u8> = if encoding.contains("gzip") {
        let mut decoder = GzDecoder::new(&raw_bytes[..]);
        let mut out = Vec::new();
        if decoder.read_to_end(&mut out).is_ok() {
            out
        } else {
            raw_bytes.to_vec()
        }
    } else if encoding.contains("deflate") {
        let mut decoder = ZlibDecoder::new(&raw_bytes[..]);
        let mut out = Vec::new();
        if decoder.read_to_end(&mut out).is_ok() {
            out
        } else {
            raw_bytes.to_vec()
        }
    } else {
        raw_bytes.to_vec()
    };

    let data = if resp_type == "base64" || resp_type == "arraybuffer" {
        base64::engine::general_purpose::STANDARD.encode(&decoded_bytes)
    } else {
        String::from_utf8_lossy(&decoded_bytes).into_owned()
    };

    Ok(HttpResponsePayload {
        status,
        headers: resp_headers,
        data,
        final_url,
    })
}

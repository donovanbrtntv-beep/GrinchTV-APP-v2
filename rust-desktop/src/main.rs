#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use flate2::read::MultiGzDecoder;
use rust_embed::RustEmbed;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{Cursor, Read};
use std::net::{IpAddr, ToSocketAddrs};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tao::event::{ElementState, Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoop};
use tao::keyboard::KeyCode;
use tao::window::{Fullscreen, Icon, WindowBuilder};
use tiny_http::{Header, Request, Response, Server, StatusCode};
use ureq::{Agent, AgentBuilder, Error as UreqError};
use url::{form_urlencoded, Url};
use wry::{WebContext, WebViewBuilder};

mod updater;

const TMDB_BASE: &str = "https://api.themoviedb.org/3";
const FALLBACK_TMDB_KEY: &str = "654f94ee99774ed54360cbe7fedd8393";
const FRANCE_EPG_URL: &str = "https://xmltvfr.fr/xmltv/xmltv_fr.xml.gz";
const EPG_CACHE_TTL: Duration = Duration::from_secs(2 * 60 * 60);
const TMDB_CACHE_TTL: Duration = Duration::from_secs(10 * 60);
const MAX_EPG_UNCOMPRESSED_BYTES: usize = 200 * 1024 * 1024;

#[derive(RustEmbed)]
#[folder = "../dist"]
struct DistAssets;

struct CachedBytes {
    expires_at: Instant,
    content_type: String,
    data: Vec<u8>,
}

struct AppState {
    tmdb_key: String,
    http_agent: Agent,
    epg_agent: Agent,
    epg_cache_path: PathBuf,
    tmdb_cache: Mutex<HashMap<String, CachedBytes>>,
    epg_cache: Mutex<Option<(Instant, Vec<u8>)>>,
    epg_fetch_lock: Mutex<()>,
    updater: Arc<updater::Updater>,
}

#[derive(Serialize)]
struct EpgProgram {
    #[serde(rename = "channelId")]
    channel_id: String,
    title: String,
    description: String,
    category: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    icon: Option<String>,
    start: i64,
    stop: i64,
}

#[derive(Serialize)]
struct EpgGuide {
    #[serde(rename = "updatedAt")]
    updated_at: i64,
    #[serde(rename = "byChannelId")]
    by_channel_id: HashMap<String, Vec<EpgProgram>>,
    #[serde(rename = "channelNameToId")]
    channel_name_to_id: HashMap<String, String>,
    #[serde(rename = "iconByChannelId")]
    icon_by_channel_id: HashMap<String, String>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn make_header(name: &str, value: &str) -> Option<Header> {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).ok()
}

fn respond_json_error(req: Request, status: u16, msg: &str) {
    let bytes = serde_json::json!({ "error": msg }).to_string().into_bytes();
    let len = bytes.len();
    let mut headers = Vec::new();
    if let Some(h) = make_header("Content-Type", "application/json; charset=utf-8") {
        headers.push(h);
    }
    let resp = Response::new(
        StatusCode(status),
        headers,
        Cursor::new(bytes),
        Some(len),
        None,
    );
    let _ = req.respond(resp);
}

fn respond_bytes(req: Request, status: u16, content_type: &str, cache_control: Option<&str>, bytes: Vec<u8>) {
    let len = bytes.len();
    let mut headers = Vec::new();
    if let Some(h) = make_header("Content-Type", content_type) {
        headers.push(h);
    }
    if let Some(cc) = cache_control {
        if let Some(h) = make_header("Cache-Control", cc) {
            headers.push(h);
        }
    }
    let resp = Response::new(StatusCode(status), headers, Cursor::new(bytes), Some(len), None);
    let _ = req.respond(resp);
}

fn load_tmdb_key() -> String {
    if let Ok(val) = std::env::var("TMDB_API_KEY") {
        let trimmed = val.trim().trim_matches('"').trim_matches('\'');
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(".env"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join(".env"));
    }

    for path in candidates {
        if let Ok(content) = fs::read_to_string(&path) {
            for line in content.lines() {
                let line = line.trim();
                if let Some(rest) = line.strip_prefix("TMDB_API_KEY") {
                    let rest = rest.trim_start();
                    if let Some(val) = rest.strip_prefix('=') {
                        let cleaned = val.trim().trim_matches('"').trim_matches('\'');
                        if !cleaned.is_empty() {
                            return cleaned.to_string();
                        }
                    }
                }
            }
        }
    }

    FALLBACK_TMDB_KEY.to_string()
}

fn is_private_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            o[0] == 0
                || o[0] == 10
                || o[0] == 127
                || (o[0] == 169 && o[1] == 254)
                || (o[0] == 172 && (16..=31).contains(&o[1]))
                || (o[0] == 192 && o[1] == 168)
                || o[0] >= 224
        }
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_private_ip(IpAddr::V4(mapped));
            }
            let seg = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || (seg[0] & 0xfe00) == 0xfc00
                || (seg[0] & 0xffc0) == 0xfe80
        }
    }
}

fn assert_safe_url(raw: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw).map_err(|_| "URL invalide".to_string())?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err("Protocole interdit".to_string());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "Hôte manquant".to_string())?
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    if host.is_empty() || host == "localhost" || host.ends_with(".local") {
        return Err("Hôte interdit".to_string());
    }

    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_private_ip(ip) {
            return Err("IP privée interdite".to_string());
        }
        return Ok(parsed);
    }

    let port = parsed.port_or_known_default().unwrap_or(80);
    let addrs = (host.as_str(), port)
        .to_socket_addrs()
        .map_err(|_| "Résolution DNS impossible".to_string())?;
    let mut found = false;
    for sa in addrs {
        found = true;
        if is_private_ip(sa.ip()) {
            return Err("IP privée interdite".to_string());
        }
    }
    if !found {
        return Err("Hôte introuvable".to_string());
    }

    Ok(parsed)
}

fn is_allowed_tmdb_path(endpoint: &str) -> bool {
    !endpoint.is_empty()
        && !endpoint.contains("..")
        && endpoint
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'/' || b == b'_' || b == b'-')
}

fn fetch_with_safe_redirects(
    agent: &Agent,
    start_url: &Url,
) -> Result<(Url, ureq::Response), (u16, Option<String>, String)> {
    let mut current = start_url.clone();
    for _ in 0..=5 {
        let result = agent
            .get(current.as_str())
            .set("User-Agent", "GrinchTV/1.0 (Media Player)")
            .set("Accept", "*/*")
            .call();

        match result {
            Ok(resp) => {
                let status = resp.status();
                if (300..400).contains(&status) {
                    if let Some(loc) = resp.header("location") {
                        let next = current
                            .join(loc)
                            .map_err(|_| (502, None, "Redirection invalide".to_string()))?;
                        assert_safe_url(next.as_str())
                            .map_err(|e| (403, None, e))?;
                        current = next;
                        continue;
                    }
                }
                return Ok((current, resp));
            }
            Err(UreqError::Status(code, resp)) => {
                if (300..400).contains(&code) {
                    if let Some(loc) = resp.header("location") {
                        let next = current
                            .join(loc)
                            .map_err(|_| (502, None, "Redirection invalide".to_string()))?;
                        assert_safe_url(next.as_str())
                            .map_err(|e| (403, None, e))?;
                        current = next;
                        continue;
                    }
                }
                let retry_after = resp.header("retry-after").map(|s| s.to_string());
                return Err((code, retry_after, format!("HTTP {}", code)));
            }
            Err(UreqError::Transport(t)) => {
                return Err((502, None, t.to_string()));
            }
        }
    }
    Err((502, None, "Trop de redirections".to_string()))
}

fn read_bounded(reader: impl Read, max_bytes: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut limited = reader.take((max_bytes + 1) as u64);
    limited
        .read_to_end(&mut out)
        .map_err(|e| e.to_string())?;
    if out.len() > max_bytes {
        return Err("Réponse trop volumineuse".to_string());
    }
    Ok(out)
}

fn encode_uri_component(s: &str) -> String {
    form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

fn rewrite_hls_manifest_with_prefix(body: &str, base_url: &Url, proxy_prefix: &str) -> String {
    let mut out = Vec::new();
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            out.push(line.to_string());
            continue;
        }
        if trimmed.starts_with('#') {
            let mut rewritten = String::with_capacity(line.len() + 32);
            let mut rest = line;
            while let Some(pos) = rest.find("URI=\"") {
                rewritten.push_str(&rest[..pos + 5]);
                let after = &rest[pos + 5..];
                if let Some(end_q) = after.find('"') {
                    let uri = &after[..end_q];
                    if let Ok(abs) = base_url.join(uri) {
                        rewritten.push_str(proxy_prefix);
                        rewritten.push_str(&encode_uri_component(abs.as_str()));
                    } else {
                        rewritten.push_str(uri);
                    }
                    rewritten.push('"');
                    rest = &after[end_q + 1..];
                } else {
                    rewritten.push_str(after);
                    rest = "";
                    break;
                }
            }
            rewritten.push_str(rest);
            out.push(rewritten);
            continue;
        }

        if let Ok(abs) = base_url.join(trimmed) {
            out.push(format!("{}{}", proxy_prefix, encode_uri_component(abs.as_str())));
        } else {
            out.push(line.to_string());
        }
    }
    out.join("\n")
}

fn rewrite_hls_manifest(body: &str, base_url: &Url) -> String {
    rewrite_hls_manifest_with_prefix(body, base_url, "/api/iptv/stream?url=")
}

fn handle_tmdb(req: Request, req_url: &Url, state: &AppState) {
    let endpoint = req_url.path().trim_start_matches("/api/tmdb/");
    if !is_allowed_tmdb_path(endpoint) {
        respond_json_error(req, 400, "Endpoint invalide");
        return;
    }

    let mut target = match Url::parse(&format!("{}/{}", TMDB_BASE, endpoint)) {
        Ok(u) => u,
        Err(_) => {
            respond_json_error(req, 400, "Endpoint invalide");
            return;
        }
    };

    let mut has_lang = false;
    {
        let mut qp = target.query_pairs_mut();
        qp.append_pair("api_key", &state.tmdb_key);
        for (k, v) in req_url.query_pairs() {
            if k != "api_key" {
                if k == "language" {
                    has_lang = true;
                }
                qp.append_pair(&k, &v);
            }
        }
        if !has_lang {
            qp.append_pair("language", "fr-FR");
        }
    }

    let cache_key = target.as_str().to_string();
    if let Ok(guard) = state.tmdb_cache.lock() {
        if let Some(hit) = guard.get(&cache_key) {
            if Instant::now() < hit.expires_at {
                respond_bytes(
                    req,
                    200,
                    &hit.content_type,
                    Some("public, max-age=300"),
                    hit.data.clone(),
                );
                return;
            }
        }
    }

    match state
        .http_agent
        .get(target.as_str())
        .set("User-Agent", "GrinchTV/1.0")
        .set("Accept", "application/json")
        .call()
    {
        Ok(resp) => {
            let status = resp.status();
            let ct = resp
                .header("content-type")
                .unwrap_or("application/json; charset=utf-8")
                .to_string();
            match read_bounded(resp.into_reader(), 4 * 1024 * 1024) {
                Ok(data) => {
                    if status == 200 {
                        if let Ok(mut guard) = state.tmdb_cache.lock() {
                            if guard.len() > 400 {
                                guard.clear();
                            }
                            guard.insert(
                                cache_key,
                                CachedBytes {
                                    expires_at: Instant::now() + TMDB_CACHE_TTL,
                                    content_type: ct.clone(),
                                    data: data.clone(),
                                },
                            );
                        }
                    }
                    respond_bytes(req, status, &ct, Some("public, max-age=300"), data);
                }
                Err(e) => respond_json_error(req, 502, &e),
            }
        }
        Err(UreqError::Status(code, resp)) => {
            let ct = resp
                .header("content-type")
                .unwrap_or("application/json; charset=utf-8")
                .to_string();
            let data = read_bounded(resp.into_reader(), 1024 * 1024).unwrap_or_default();
            respond_bytes(req, code, &ct, None, data);
        }
        Err(UreqError::Transport(t)) => respond_json_error(req, 502, &t.to_string()),
    }
}

fn handle_iptv(req: Request, req_url: &Url, state: &AppState, is_stream: bool) {
    let raw_url = req_url
        .query_pairs()
        .find(|(k, _)| k == "url")
        .map(|(_, v)| v.into_owned())
        .unwrap_or_default();

    let safe_url = match assert_safe_url(&raw_url) {
        Ok(u) => u,
        Err(e) => {
            respond_json_error(req, 400, &e);
            return;
        }
    };

    let (final_url, resp) = match fetch_with_safe_redirects(&state.http_agent, &safe_url) {
        Ok(pair) => pair,
        Err((status, retry_after, msg)) => {
            let mut headers = Vec::new();
            if let Some(h) = make_header("Content-Type", "text/plain; charset=utf-8") {
                headers.push(h);
            }
            if let Some(ra) = retry_after {
                if let Some(h) = make_header("Retry-After", &ra) {
                    headers.push(h);
                }
            }
            let bytes = msg.into_bytes();
            let len = bytes.len();
            let r = Response::new(StatusCode(status), headers, Cursor::new(bytes), Some(len), None);
            let _ = req.respond(r);
            return;
        }
    };

    let status = resp.status();
    let ct = resp
        .header("content-type")
        .unwrap_or("application/octet-stream")
        .to_string();

    if !is_stream {
        match read_bounded(resp.into_reader(), 25 * 1024 * 1024) {
            Ok(buf) => {
                let is_gz = final_url.as_str().to_ascii_lowercase().ends_with(".gz")
                    || (buf.len() >= 2 && buf[0] == 0x1f && buf[1] == 0x8b);
                if is_gz {
                    let decoder = MultiGzDecoder::new(Cursor::new(buf));
                    match read_bounded(decoder, 120 * 1024 * 1024) {
                        Ok(out) => respond_bytes(
                            req,
                            200,
                            "application/xml; charset=utf-8",
                            None,
                            out,
                        ),
                        Err(e) => respond_json_error(req, 502, &e),
                    }
                } else {
                    respond_bytes(req, status, &ct, None, buf);
                }
            }
            Err(e) => respond_json_error(req, 502, &e),
        }
        return;
    }

    let looks_m3u8 = final_url.as_str().to_ascii_lowercase().contains(".m3u8")
        || ct.to_ascii_lowercase().contains("mpegurl");

    if looks_m3u8 {
        match read_bounded(resp.into_reader(), 4 * 1024 * 1024) {
            Ok(buf) => {
                let body = String::from_utf8_lossy(&buf);
                if body.trim_start().starts_with("#EXTM3U") {
                    let rewritten = rewrite_hls_manifest(&body, &final_url);
                    respond_bytes(
                        req,
                        200,
                        "application/vnd.apple.mpegurl; charset=utf-8",
                        Some("no-store"),
                        rewritten.into_bytes(),
                    );
                } else {
                    respond_bytes(req, status, &ct, None, buf);
                }
            }
            Err(e) => respond_json_error(req, 502, &e),
        }
        return;
    }

    let content_length = resp
        .header("content-length")
        .and_then(|v| v.parse::<usize>().ok());
    let mut headers = Vec::new();
    if let Some(h) = make_header("Content-Type", &ct) {
        headers.push(h);
    }
    if let Some(h) = make_header("Cache-Control", "public, max-age=60") {
        headers.push(h);
    }
    let reader = resp.into_reader();
    let streamed = Response::new(StatusCode(status), headers, reader, content_length, None);
    let _ = req.respond(streamed);
}

fn decode_xml_entities(input: &str) -> String {
    if !input.contains('&') {
        return input.to_string();
    }
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let after = &rest[amp + 1..];
        if let Some(semi) = after.find(';') {
            if semi <= 12 {
                let entity = &after[..semi];
                let ch_opt = match entity {
                    "amp" => Some('&'),
                    "lt" => Some('<'),
                    "gt" => Some('>'),
                    "quot" => Some('"'),
                    "apos" => Some('\''),
                    "nbsp" => Some(' '),
                    "eacute" => Some('é'),
                    "egrave" => Some('è'),
                    "ecirc" => Some('ê'),
                    "euml" => Some('ë'),
                    "Eacute" => Some('É'),
                    "Egrave" => Some('È'),
                    "Ecirc" => Some('Ê'),
                    "Euml" => Some('Ë'),
                    "agrave" => Some('à'),
                    "acirc" => Some('â'),
                    "auml" => Some('ä'),
                    "Agrave" => Some('À'),
                    "Acirc" => Some('Â'),
                    "ccedil" => Some('ç'),
                    "Ccedil" => Some('Ç'),
                    "icirc" => Some('î'),
                    "iuml" => Some('ï'),
                    "Icirc" => Some('Î'),
                    "Iuml" => Some('Ï'),
                    "ocirc" => Some('ô'),
                    "ouml" => Some('ö'),
                    "Ocirc" => Some('Ô'),
                    "oelig" => Some('œ'),
                    "OElig" => Some('Œ'),
                    "ugrave" => Some('ù'),
                    "ucirc" => Some('û'),
                    "uuml" => Some('ü'),
                    "Ugrave" => Some('Ù'),
                    "Ucirc" => Some('Û'),
                    "rsquo" | "lsquo" => Some('\''),
                    "rdquo" | "ldquo" => Some('"'),
                    "laquo" => Some('«'),
                    "raquo" => Some('»'),
                    "ndash" => Some('–'),
                    "mdash" => Some('—'),
                    "hellip" => Some('…'),
                    _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                        u32::from_str_radix(&entity[2..], 16)
                            .ok()
                            .and_then(char::from_u32)
                    }
                    _ if entity.starts_with('#') => entity[1..]
                        .parse::<u32>()
                        .ok()
                        .and_then(char::from_u32),
                    _ => None,
                };
                if let Some(c) = ch_opt {
                    out.push(c);
                    rest = &after[semi + 1..];
                    continue;
                }
            }
        }
        out.push('&');
        rest = after;
    }
    out.push_str(rest);
    out
}

fn strip_french_diacritics(c: char) -> char {
    match c {
        'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'À' | 'Á' | 'Â' | 'Ã' | 'Ä' | 'Å' => 'a',
        'ç' | 'Ç' => 'c',
        'è' | 'é' | 'ê' | 'ë' | 'È' | 'É' | 'Ê' | 'Ë' => 'e',
        'ì' | 'í' | 'î' | 'ï' | 'Ì' | 'Í' | 'Î' | 'Ï' => 'i',
        'ñ' | 'Ñ' => 'n',
        'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'Ò' | 'Ó' | 'Ô' | 'Õ' | 'Ö' => 'o',
        'ù' | 'ú' | 'û' | 'ü' | 'Ù' | 'Ú' | 'Û' | 'Ü' => 'u',
        'ý' | 'ÿ' | 'Ý' => 'y',
        other => other.to_ascii_lowercase(),
    }
}

fn norm_exact(val: &str) -> String {
    val.chars()
        .map(strip_french_diacritics)
        .filter(|c| c.is_ascii_alphanumeric() || *c == '+')
        .collect()
}

fn norm_fuzzy(val: &str) -> String {
    let folded: String = val
        .chars()
        .map(strip_french_diacritics)
        .map(|c| if c.is_ascii() { c } else { ' ' })
        .collect();
    let mut cleaned = String::with_capacity(folded.len());
    let bytes = folded.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'(' {
            if let Some(end) = folded[i + 1..].find(')') {
                let inner = &folded[i + 1..i + 1 + end];
                if !inner.is_empty() && inner.bytes().all(|b| b.is_ascii_digit()) {
                    i += end + 2;
                    continue;
                }
            }
        }
        cleaned.push(bytes[i] as char);
        i += 1;
    }

    let mut out = String::new();
    for raw_tok in cleaned.split(|c: char| !c.is_ascii_alphanumeric() && c != '+') {
        if raw_tok.is_empty() {
            continue;
        }
        match raw_tok {
            "fhd" | "uhd" | "4k" | "hd" | "sd" | "hevc" | "h265" | "vip" | "backup" | "raw"
            | "fr" | "france" => continue,
            _ => {
                let replaced = raw_tok.replace("plus", "+");
                out.push_str(&replaced);
            }
        }
    }
    out
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = y - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn parse_xmltv_ts(raw: &str) -> i64 {
    let s = raw.trim();
    if s.len() < 14 || !s.as_bytes()[..14].iter().all(|b| b.is_ascii_digit()) {
        return 0;
    }
    let y: i64 = s[0..4].parse().unwrap_or(0);
    let mo: i64 = s[4..6].parse().unwrap_or(0);
    let d: i64 = s[6..8].parse().unwrap_or(0);
    let h: i64 = s[8..10].parse().unwrap_or(0);
    let mi: i64 = s[10..12].parse().unwrap_or(0);
    let sec: i64 = s[12..14].parse().unwrap_or(0);
    if mo < 1 || mo > 12 || d < 1 || d > 31 {
        return 0;
    }

    let tz_part = s[14..].trim();
    let offset_secs: i64 = if tz_part.len() == 5
        && (tz_part.starts_with('+') || tz_part.starts_with('-'))
        && tz_part[1..].bytes().all(|b| b.is_ascii_digit())
    {
        let sign = if tz_part.starts_with('-') { -1 } else { 1 };
        let oh: i64 = tz_part[1..3].parse().unwrap_or(0);
        let om: i64 = tz_part[3..5].parse().unwrap_or(0);
        sign * (oh * 3600 + om * 60)
    } else {
        0
    };

    let days = days_from_civil(y, mo, d);
    let utc_secs = days * 86400 + h * 3600 + mi * 60 + sec - offset_secs;
    utc_secs * 1000
}

fn extract_attr<'a>(tag: &'a str, attr: &str) -> Option<&'a str> {
    let needle = format!("{}=\"", attr);
    let idx = tag.find(&needle)?;
    let after = &tag[idx + needle.len()..];
    let end = after.find('"')?;
    Some(&after[..end])
}

fn extract_tag_text<'a>(block: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{}", tag);
    let start = block.find(&open)?;
    let after_open = &block[start + open.len()..];
    let gt = after_open.find('>')?;
    let body = &after_open[gt + 1..];
    let close = format!("</{}>", tag);
    let end = body.find(&close)?;
    Some(&body[..end])
}

fn safe_http(raw: &str) -> Option<String> {
    let u = Url::parse(raw).ok()?;
    if u.scheme() == "http" || u.scheme() == "https" {
        Some(u.to_string())
    } else {
        None
    }
}

fn process_xml_buffer(
    xml: &mut String,
    min_cutoff: i64,
    max_cutoff: i64,
    by_channel_id: &mut HashMap<String, Vec<EpgProgram>>,
    channel_name_to_id: &mut HashMap<String, String>,
    icon_by_channel_id: &mut HashMap<String, String>,
) {
    let mut cursor = 0usize;
    while cursor < xml.len() {
        let next_ch = xml[cursor..].find("<channel ").map(|o| cursor + o);
        let next_pr = xml[cursor..].find("<programme ").map(|o| cursor + o);

        let (start_idx, is_channel) = match (next_ch, next_pr) {
            (None, None) => {
                let mut keep = xml.len().saturating_sub(64);
                while keep < xml.len() && !xml.is_char_boundary(keep) {
                    keep += 1;
                }
                if keep > cursor {
                    cursor = keep;
                }
                break;
            }
            (Some(c), None) => (c, true),
            (None, Some(p)) => (p, false),
            (Some(c), Some(p)) => {
                if c < p {
                    (c, true)
                } else {
                    (p, false)
                }
            }
        };

        let close_tag = if is_channel { "</channel>" } else { "</programme>" };
        let end_rel = match xml[start_idx..].find(close_tag) {
            Some(r) => r,
            None => {
                cursor = start_idx;
                break;
            }
        };
        let block = &xml[start_idx..start_idx + end_rel + close_tag.len()];
        cursor = start_idx + end_rel + close_tag.len();

        if is_channel {
            if let Some(raw_id) = extract_attr(block, "id") {
                let decoded_id = decode_xml_entities(raw_id);
                let exact_id = norm_exact(&decoded_id);
                if exact_id.is_empty() {
                    continue;
                }
                let fuzzy_id = norm_fuzzy(&decoded_id);
                channel_name_to_id.insert(exact_id.clone(), exact_id.clone());
                if !fuzzy_id.is_empty() {
                    channel_name_to_id
                        .entry(fuzzy_id)
                        .or_insert_with(|| exact_id.clone());
                }

                if let Some(icon_pos) = block.find("<icon ") {
                    if let Some(src) = extract_attr(&block[icon_pos..], "src") {
                        if let Some(safe) = safe_http(&decode_xml_entities(src)) {
                            icon_by_channel_id.insert(exact_id.clone(), safe);
                        }
                    }
                }

                let mut scan = 0usize;
                while let Some(dn_rel) = block[scan..].find("<display-name") {
                    let dn_start = scan + dn_rel;
                    if let Some(gt) = block[dn_start..].find('>') {
                        let body_start = dn_start + gt + 1;
                        if let Some(end_dn) = block[body_start..].find("</display-name>") {
                            let text = decode_xml_entities(&block[body_start..body_start + end_dn]);
                            let text = text.trim();
                            let e = norm_exact(text);
                            let f = norm_fuzzy(text);
                            if !e.is_empty() {
                                channel_name_to_id.insert(e, exact_id.clone());
                            }
                            if !f.is_empty() {
                                channel_name_to_id
                                    .entry(f)
                                    .or_insert_with(|| exact_id.clone());
                            }
                            scan = body_start + end_dn + "</display-name>".len();
                            continue;
                        }
                    }
                    break;
                }
            }
        } else if let Some(open_end) = block.find('>') {
            let open_tag = &block[..open_end];
            if let (Some(s_raw), Some(e_raw), Some(c_raw)) = (
                extract_attr(open_tag, "start"),
                extract_attr(open_tag, "stop"),
                extract_attr(open_tag, "channel"),
            ) {
                let start = parse_xmltv_ts(s_raw);
                let stop = parse_xmltv_ts(e_raw);
                if start > 0 && stop > 0 && stop >= min_cutoff && start <= max_cutoff {
                    let exact_id = norm_exact(&decode_xml_entities(c_raw));
                    let title = extract_tag_text(block, "title")
                        .map(|t| decode_xml_entities(t).trim().to_string())
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| "Programme".to_string());
                    let description = extract_tag_text(block, "desc")
                        .map(|t| decode_xml_entities(t).trim().to_string())
                        .unwrap_or_default();
                    let category = extract_tag_text(block, "category")
                        .map(|t| decode_xml_entities(t).trim().to_string())
                        .unwrap_or_default();
                    let icon = block
                        .find("<icon ")
                        .and_then(|pos| extract_attr(&block[pos..], "src"))
                        .and_then(|src| safe_http(&decode_xml_entities(src)));

                    by_channel_id.entry(exact_id.clone()).or_default().push(EpgProgram {
                        channel_id: exact_id,
                        title,
                        description,
                        category,
                        icon,
                        start,
                        stop,
                    });
                }
            }
        }
    }

    if cursor > 0 {
        xml.drain(..cursor);
    }
}

fn build_france_epg_json(agent: &Agent) -> Result<Vec<u8>, String> {
    let resp = agent
        .get(FRANCE_EPG_URL)
        .set("User-Agent", "GrinchTV-Desktop/1.0")
        .call()
        .map_err(|e| e.to_string())?;

    let mut reader = resp.into_reader();
    let mut magic = [0u8; 2];
    let mut first_n = 0usize;
    while first_n < 2 {
        let n = reader.read(&mut magic[first_n..]).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        first_n += n;
    }

    let chained = Cursor::new(magic[..first_n].to_vec()).chain(reader);
    let mut stream: Box<dyn Read> = if first_n == 2 && magic == [0x1f, 0x8b] {
        Box::new(MultiGzDecoder::new(chained))
    } else {
        Box::new(chained)
    };

    let now = now_ms();
    let min_cutoff = now - 2 * 3600 * 1000;
    let max_cutoff = now + 24 * 3600 * 1000;

    let mut by_channel_id: HashMap<String, Vec<EpgProgram>> = HashMap::new();
    let mut channel_name_to_id: HashMap<String, String> = HashMap::new();
    let mut icon_by_channel_id: HashMap<String, String> = HashMap::new();

    let mut pending_bytes: Vec<u8> = Vec::new();
    let mut xml_buf = String::with_capacity(256 * 1024);
    let mut read_buf = vec![0u8; 128 * 1024];
    let mut total_uncompressed: usize = 0;

    loop {
        let n = stream.read(&mut read_buf).map_err(|e| e.to_string())?;
        if n > 0 {
            total_uncompressed += n;
            if total_uncompressed > MAX_EPG_UNCOMPRESSED_BYTES {
                return Err("Flux EPG trop volumineux".to_string());
            }
            pending_bytes.extend_from_slice(&read_buf[..n]);
            match std::str::from_utf8(&pending_bytes) {
                Ok(s) => {
                    xml_buf.push_str(s);
                    pending_bytes.clear();
                }
                Err(err) => {
                    let valid = err.valid_up_to();
                    if valid > 0 {
                        if let Ok(s) = std::str::from_utf8(&pending_bytes[..valid]) {
                            xml_buf.push_str(s);
                        }
                    }
                    if let Some(err_len) = err.error_len() {
                        xml_buf.push('\u{FFFD}');
                        pending_bytes.drain(..valid + err_len);
                    } else {
                        pending_bytes.drain(..valid);
                    }
                }
            }
        }

        if xml_buf.len() > 64 * 1024 || n == 0 {
            process_xml_buffer(
                &mut xml_buf,
                min_cutoff,
                max_cutoff,
                &mut by_channel_id,
                &mut channel_name_to_id,
                &mut icon_by_channel_id,
            );
        }

        if n == 0 {
            break;
        }
    }

    for list in by_channel_id.values_mut() {
        list.sort_by_key(|p| p.start);
    }

    let guide = EpgGuide {
        updated_at: now,
        by_channel_id,
        channel_name_to_id,
        icon_by_channel_id,
    };

    serde_json::to_vec(&guide).map_err(|e| e.to_string())
}

fn read_fresh_disk_epg(path: &PathBuf) -> Option<Vec<u8>> {
    let meta = fs::metadata(path).ok()?;
    let modified = meta.modified().ok()?;
    let age = SystemTime::now().duration_since(modified).ok()?;
    if age < EPG_CACHE_TTL {
        fs::read(path).ok().filter(|b| !b.is_empty())
    } else {
        None
    }
}

fn handle_epg(req: Request, state: &AppState) {
    if let Ok(guard) = state.epg_cache.lock() {
        if let Some((expires_at, bytes)) = guard.as_ref() {
            if Instant::now() < *expires_at {
                respond_bytes(
                    req,
                    200,
                    "application/json; charset=utf-8",
                    Some("public, max-age=1800"),
                    bytes.clone(),
                );
                return;
            }
        }
    }

    let _fetch_guard = state.epg_fetch_lock.lock();
    if let Ok(guard) = state.epg_cache.lock() {
        if let Some((expires_at, bytes)) = guard.as_ref() {
            if Instant::now() < *expires_at {
                respond_bytes(
                    req,
                    200,
                    "application/json; charset=utf-8",
                    Some("public, max-age=1800"),
                    bytes.clone(),
                );
                return;
            }
        }
    }

    if let Some(disk_bytes) = read_fresh_disk_epg(&state.epg_cache_path) {
        if let Ok(mut guard) = state.epg_cache.lock() {
            *guard = Some((Instant::now() + EPG_CACHE_TTL, disk_bytes.clone()));
        }
        respond_bytes(
            req,
            200,
            "application/json; charset=utf-8",
            Some("public, max-age=1800"),
            disk_bytes,
        );
        return;
    }

    match build_france_epg_json(&state.epg_agent) {
        Ok(bytes) => {
            if let Ok(mut guard) = state.epg_cache.lock() {
                *guard = Some((Instant::now() + EPG_CACHE_TTL, bytes.clone()));
            }
            let _ = fs::write(&state.epg_cache_path, &bytes);
            respond_bytes(
                req,
                200,
                "application/json; charset=utf-8",
                Some("public, max-age=1800"),
                bytes,
            );
        }
        Err(e) => respond_json_error(req, 502, &e),
    }
}

fn mime_for_path(path: &str) -> &'static str {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if lower.ends_with(".js") || lower.ends_with(".mjs") {
        "text/javascript; charset=utf-8"
    } else if lower.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if lower.ends_with(".json") {
        "application/json; charset=utf-8"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".woff2") {
        "font/woff2"
    } else if lower.ends_with(".ico") {
        "image/x-icon"
    } else {
        "application/octet-stream"
    }
}

fn handle_static(req: Request, req_path: &str) {
    let trimmed = req_path.trim_start_matches('/');
    let rel = if trimmed.is_empty() { "index.html" } else { trimmed };

    let (chosen_path, asset) = if let Some(found) = DistAssets::get(rel) {
        (rel, found)
    } else if let Some(fallback) = DistAssets::get("index.html") {
        ("index.html", fallback)
    } else {
        respond_json_error(req, 404, "Assets introuvables");
        return;
    };

    let cc = if chosen_path.starts_with("assets/") {
        Some("public, max-age=31536000, immutable")
    } else {
        None
    };
    respond_bytes(req, 200, mime_for_path(chosen_path), cc, asset.data.into_owned());
}

fn handle_request(req: Request, state: &AppState) {
    let raw_url = format!("http://127.0.0.1{}", req.url());
    let parsed = match Url::parse(&raw_url) {
        Ok(u) => u,
        Err(_) => {
            respond_json_error(req, 400, "Requête invalide");
            return;
        }
    };

    let path = parsed.path();
    if path.starts_with("/api/tmdb/") {
        handle_tmdb(req, &parsed, state);
    } else if path == "/api/epg/guide" {
        handle_epg(req, state);
    } else if path == "/api/iptv/fetch" {
        handle_iptv(req, &parsed, state, false);
    } else if path == "/api/iptv/stream" {
        handle_iptv(req, &parsed, state, true);
    } else if path == "/api/blinkflux/player" {
        handle_blinkflux_player(req, &parsed, state);
    } else if path == "/api/moviez/player" {
        handle_moviez_player(req, &parsed, state);
    } else if path == "/api/moviez/stream" || path == "/api/v2/stream" {
        handle_moviez_stream(req, state);
    } else if path == "/api/heiwa/availability" {
        handle_heiwa_availability(req, &parsed, state);
    } else if path == "/api/moviez/availability" {
        handle_moviez_availability(req, &parsed, state);
    } else if path == "/api/discord/status" {
        handle_discord_status(req);
    } else if path == "/api/discord/request" {
        handle_discord_request(req, state);
    } else if path == "/api/app/update-status" {
        let bytes = serde_json::to_vec(&state.updater.snapshot()).unwrap_or_else(|_| b"{}".to_vec());
        respond_bytes(
            req,
            200,
            "application/json; charset=utf-8",
            Some("no-store"),
            bytes,
        );
    } else if path == "/api/app/check-update" {
        if req.method().as_str() == "POST" {
            state.updater.start_check();
        }
        let bytes = serde_json::to_vec(&state.updater.snapshot()).unwrap_or_else(|_| b"{}".to_vec());
        respond_bytes(
            req,
            200,
            "application/json; charset=utf-8",
            Some("no-store"),
            bytes,
        );
    } else if path == "/api/app/dismiss-release-notes" {
        if req.method().as_str() == "POST" {
            state.updater.dismiss_release_notes();
        }
        let bytes = serde_json::to_vec(&state.updater.snapshot()).unwrap_or_else(|_| b"{}".to_vec());
        respond_bytes(
            req,
            200,
            "application/json; charset=utf-8",
            Some("no-store"),
            bytes,
        );
    } else if path == "/api/health" {
        respond_bytes(
            req,
            200,
            "application/json; charset=utf-8",
            None,
            br#"{"status":"ok"}"#.to_vec(),
        );
    } else {
        handle_static(req, path);
    }
}

fn handle_heiwa_availability(req: Request, req_url: &Url, state: &AppState) {
    let mut media_type = String::new();
    let mut media_id = String::new();
    let mut base_raw = "https://heiwastream.fr".to_string();
    let mut force_refresh = false;

    for (k, v) in req_url.query_pairs() {
        match k.as_ref() {
            "type" => media_type = v.trim().to_string(),
            "id" => media_id = v.trim().to_string(),
            "base" if !v.trim().is_empty() => base_raw = v.trim().to_string(),
            "refresh" if v.trim() == "1" => force_refresh = true,
            _ => {}
        }
    }

    if (media_type != "movie" && media_type != "tv")
        || media_id.is_empty()
        || !media_id.bytes().all(|b| b.is_ascii_digit())
    {
        respond_bytes(
            req,
            400,
            "application/json; charset=utf-8",
            None,
            br#"{"available":false}"#.to_vec(),
        );
        return;
    }

    let safe_base = match assert_safe_url(&base_raw) {
        Ok(u) => u,
        Err(_) => {
            respond_bytes(
                req,
                200,
                "application/json; charset=utf-8",
                None,
                br#"{"available":false}"#.to_vec(),
            );
            return;
        }
    };

    let origin = safe_base.origin().ascii_serialization();
    let cache_key = format!("heiwa_avail:{}:{}:{}", origin, media_type, media_id);
    if !force_refresh {
        if let Ok(guard) = state.tmdb_cache.lock() {
            if let Some(hit) = guard.get(&cache_key) {
                if Instant::now() < hit.expires_at {
                    respond_bytes(
                        req,
                        200,
                        &hit.content_type,
                        Some("no-store"),
                        hit.data.clone(),
                    );
                    return;
                }
            }
        }
    }

    let api_url = format!("{}/api/v1/media/{}/{}", origin, media_type, media_id);
    let mut available = false;
    let mut haute_qualite: Option<bool> = None;
    let mut quality_status: Option<&'static str> = None;
    let mut hd_langs: Vec<String> = Vec::new();
    let mut cam_langs: Vec<String> = Vec::new();

    if let Ok(resp) = state
        .http_agent
        .get(&api_url)
        .set(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        .set("Accept", "application/json")
        .set("X-Requested-With", "heiwa-web")
        .call()
    {
        if resp.status() == 200 {
            if let Ok(bytes) = read_bounded(resp.into_reader(), 512 * 1024) {
                if let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                    available = val
                        .get("hasLinks")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false);
                    haute_qualite = val.get("hauteQualite").and_then(|v| v.as_bool());
                }
            }
        }
    }

    if available && media_type == "movie" {
        quality_status = Some(if haute_qualite == Some(true) { "hd" } else { "unknown" });
        let links_url = format!("{}/api/v1/media/movie/{}/links", origin, media_id);
        if let Ok(lresp) = state
            .http_agent
            .get(&links_url)
            .set(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            )
            .set("Accept", "application/json")
            .set("X-Requested-With", "heiwa-web")
            .call()
        {
            if lresp.status() == 200 {
                if let Ok(lbytes) = read_bounded(lresp.into_reader(), 512 * 1024) {
                    if let Ok(lval) = serde_json::from_slice::<serde_json::Value>(&lbytes) {
                        if let Some(links) = lval.get("links").and_then(|v| v.as_array()) {
                            let mut has_hd = false;
                            let mut has_cam = false;
                            for link in links {
                                let q = link
                                    .get("quality")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .trim()
                                    .to_ascii_lowercase();
                                let is_cam = matches!(
                                    q.as_str(),
                                    "cam"
                                        | "hdcam"
                                        | "ts"
                                        | "hdts"
                                        | "telesync"
                                        | "telecine"
                                        | "tc"
                                        | "scr"
                                        | "dvdscr"
                                        | "r5"
                                        | "workprint"
                                        | "cinema"
                                );
                                let mut langs: Vec<String> = Vec::new();
                                if let Some(arr) = link.get("languages").and_then(|v| v.as_array()) {
                                    for item in arr {
                                        if let Some(s) = item.as_str() {
                                            let up = s.trim().to_ascii_uppercase();
                                            if !up.is_empty() {
                                                langs.push(up);
                                            }
                                        }
                                    }
                                }
                                if langs.is_empty() {
                                    if let Some(s) = link.get("language").and_then(|v| v.as_str()) {
                                        let up = s.trim().to_ascii_uppercase();
                                        if !up.is_empty() {
                                            langs.push(up);
                                        }
                                    }
                                }
                                if is_cam {
                                    has_cam = true;
                                    for l in langs {
                                        if !cam_langs.contains(&l) {
                                            cam_langs.push(l);
                                        }
                                    }
                                } else {
                                    has_hd = true;
                                    for l in langs {
                                        if !hd_langs.contains(&l) {
                                            hd_langs.push(l);
                                        }
                                    }
                                }
                            }
                            if has_hd && !has_cam {
                                quality_status = Some("hd");
                            } else if has_hd && has_cam {
                                quality_status = Some("mixed");
                            } else if has_cam && !has_hd {
                                quality_status = Some("cam");
                            }
                        }
                    }
                }
            }
        }
    }

    let mut payload = serde_json::json!({ "available": available });
    if let Some(obj) = payload.as_object_mut() {
        if let Some(hq) = haute_qualite {
            obj.insert("hauteQualite".to_string(), serde_json::Value::Bool(hq));
        }
        if let Some(qs) = quality_status {
            obj.insert(
                "qualityStatus".to_string(),
                serde_json::Value::String(qs.to_string()),
            );
            obj.insert("hdLanguages".to_string(), serde_json::json!(hd_langs));
            obj.insert("camLanguages".to_string(), serde_json::json!(cam_langs));
        }
    }
    let body = payload.to_string().into_bytes();
    let ttl_secs = if available { 15 * 60 } else { 90 };
    if let Ok(mut guard) = state.tmdb_cache.lock() {
        if guard.len() > 500 {
            guard.clear();
        }
        guard.insert(
            cache_key,
            CachedBytes {
                expires_at: Instant::now() + Duration::from_secs(ttl_secs),
                content_type: "application/json; charset=utf-8".to_string(),
                data: body.clone(),
            },
        );
    }

    respond_bytes(
        req,
        200,
        "application/json; charset=utf-8",
        Some(if available { "public, max-age=300" } else { "no-store" }),
        body,
    );
}

fn handle_moviez_availability(req: Request, req_url: &Url, state: &AppState) {
    let mut media_type = String::new();
    let mut media_id = String::new();
    let mut season = "1".to_string();
    let mut episode = "1".to_string();
    let mut base_raw = "https://api.moviez.ac".to_string();
    let mut force_refresh = false;

    for (k, v) in req_url.query_pairs() {
        match k.as_ref() {
            "type" => media_type = v.trim().to_string(),
            "id" => media_id = v.trim().to_string(),
            "season" if !v.trim().is_empty() && v.trim().bytes().all(|b| b.is_ascii_digit()) => {
                season = v.trim().to_string();
            }
            "episode" if !v.trim().is_empty() && v.trim().bytes().all(|b| b.is_ascii_digit()) => {
                episode = v.trim().to_string();
            }
            "base" if !v.trim().is_empty() => base_raw = v.trim().to_string(),
            "refresh" if v.trim() == "1" => force_refresh = true,
            _ => {}
        }
    }

    if (media_type != "movie" && media_type != "tv")
        || media_id.is_empty()
        || !media_id.bytes().all(|b| b.is_ascii_digit())
    {
        respond_bytes(
            req,
            400,
            "application/json; charset=utf-8",
            None,
            br#"{"available":false}"#.to_vec(),
        );
        return;
    }

    let safe_base = match assert_safe_url(&base_raw) {
        Ok(u) => u,
        Err(_) => {
            respond_bytes(
                req,
                200,
                "application/json; charset=utf-8",
                None,
                br#"{"available":false}"#.to_vec(),
            );
            return;
        }
    };

    let origin = safe_base.origin().ascii_serialization();
    let cache_key = format!(
        "moviez_avail:{}:{}:{}:{}",
        origin,
        media_type,
        media_id,
        if media_type == "tv" {
            format!("{}x{}", season, episode)
        } else {
            "0".to_string()
        }
    );
    if !force_refresh {
        if let Ok(guard) = state.tmdb_cache.lock() {
            if let Some(hit) = guard.get(&cache_key) {
                if Instant::now() < hit.expires_at {
                    respond_bytes(
                        req,
                        200,
                        &hit.content_type,
                        Some("no-store"),
                        hit.data.clone(),
                    );
                    return;
                }
            }
        }
    }

    let target_url = if media_type == "movie" {
        format!("{}/{}?lang=vf&color=22c55e&hide=speed,settings", origin, media_id)
    } else {
        format!(
            "{}/serie/{}/{}/{}?next=1&lang=vf&color=22c55e&hide=speed,settings",
            origin, media_id, season, episode
        )
    };
    let mut available = false;
    if let Ok(resp) = state
        .http_agent
        .get(&target_url)
        .set(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        .set("Accept", "text/html,application/xhtml+xml,*/*;q=0.8")
        .set("Referer", &format!("{}/", origin))
        .call()
    {
        if resp.status() == 200 {
            if let Ok(bytes) = read_bounded(resp.into_reader(), 512 * 1024) {
                let text = String::from_utf8_lossy(&bytes);
                available = text.contains("window.P2");
            }
        }
    }

    let body = serde_json::json!({ "available": available })
        .to_string()
        .into_bytes();
    let ttl_secs = if available { 15 * 60 } else { 90 };
    if let Ok(mut guard) = state.tmdb_cache.lock() {
        if guard.len() > 500 {
            guard.clear();
        }
        guard.insert(
            cache_key,
            CachedBytes {
                expires_at: Instant::now() + Duration::from_secs(ttl_secs),
                content_type: "application/json; charset=utf-8".to_string(),
                data: body.clone(),
            },
        );
    }

    respond_bytes(
        req,
        200,
        "application/json; charset=utf-8",
        Some(if available { "public, max-age=300" } else { "no-store" }),
        body,
    );
}

fn is_allowed_blinkflux_route(route: &str) -> bool {
    let lower = route.to_ascii_lowercase();
    let parts: Vec<&str> = lower.split('/').collect();
    parts.len() == 3
        && (parts[0] == "movies" || parts[0] == "series")
        && !parts[1].is_empty()
        && parts[1].bytes().all(|b| b.is_ascii_digit())
        && parts[2] == "player"
}

fn is_blinkflux_ad_script(attrs_lower: &str, body_lower: &str) -> bool {
    if body_lower.contains("encrypted_payload") || body_lower.contains("setupplayer") {
        return false;
    }
    if attrs_lower.contains("data-cfasync") {
        return true;
    }
    const NEEDLES: &[&str] = &[
        "pgo99",
        "autorepairworcester",
        "tawk.to",
        "tawk_api",
        "googletagmanager",
        "gtag(",
        "datalayer",
        "adsterra",
        "popads",
        "popcash",
        "monetag",
        "propellerads",
        "hilltopads",
        "galaksion",
        "rollerads",
        "richads",
        "clickadu",
        "exoclick",
        "juicyads",
        "trafficjunky",
        "ero-advertising",
        "revcontent",
        "mgid",
        "al5sm",
        "acscdn",
        "tsyndicate",
        "magsrv",
        "outbrain",
        "taboola",
    ];
    for n in NEEDLES {
        if attrs_lower.contains(n) || body_lower.contains(n) {
            return true;
        }
    }
    false
}

fn is_allowed_blinkflux_script(attrs_lower: &str, body_lower: &str, allowed_host: &str) -> bool {
    if is_blinkflux_ad_script(attrs_lower, body_lower) {
        return false;
    }
    if let Some(src_pos) = attrs_lower.find("src=") {
        let rest = &attrs_lower[src_pos + 4..];
        let quote = rest.as_bytes().first().copied().unwrap_or(0);
        let src_val = if quote == b'"' || quote == b'\'' {
            rest[1..].split(quote as char).next().unwrap_or("")
        } else {
            rest.split_whitespace().next().unwrap_or("")
        };
        if let Ok(u) = Url::parse(src_val) {
            if let Some(h) = u.host_str() {
                let hl = h.to_ascii_lowercase();
                return hl == "cdn.vidstack.io"
                    || hl.ends_with(".cdn.vidstack.io")
                    || hl == "cdn.jsdelivr.net"
                    || hl.ends_with(".cdn.jsdelivr.net")
                    || hl == allowed_host
                    || hl.ends_with(&format!(".{}", allowed_host));
            }
        }
        return false;
    }
    body_lower.contains("encrypted_payload") || body_lower.contains("setupplayer")
}

fn strip_blinkflux_ad_scripts(html: &str, allowed_host: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len());
    let mut cursor = 0usize;
    while cursor < html.len() {
        let Some(rel_open) = lower[cursor..].find("<script") else {
            out.push_str(&html[cursor..]);
            break;
        };
        let open_idx = cursor + rel_open;
        out.push_str(&html[cursor..open_idx]);
        let after_tag = open_idx + 7;
        let next_ch = html.as_bytes().get(after_tag).copied().unwrap_or(0);
        if next_ch != b' ' && next_ch != b'>' && next_ch != b'\t' && next_ch != b'\n' && next_ch != b'\r' {
            out.push_str(&html[open_idx..after_tag]);
            cursor = after_tag;
            continue;
        }
        let Some(rel_gt) = lower[after_tag..].find('>') else {
            out.push_str(&html[open_idx..]);
            break;
        };
        let gt_idx = after_tag + rel_gt;
        let Some(rel_close) = lower[gt_idx + 1..].find("</script>") else {
            out.push_str(&html[open_idx..]);
            break;
        };
        let close_start = gt_idx + 1 + rel_close;
        let close_end = close_start + "</script>".len();
        let attrs_lower = &lower[after_tag..gt_idx];
        let body_lower = &lower[gt_idx + 1..close_start];
        if is_allowed_blinkflux_script(attrs_lower, body_lower, allowed_host) {
            out.push_str(&html[open_idx..close_end]);
        }
        cursor = close_end;
    }
    out
}

fn build_proxy_video_tracker_script() -> &'static str {
    r#"<script>(function(){
if(window.__grinchtv_tracker_installed)return;
window.__grinchtv_tracker_installed=true;
var hooked=new WeakSet();
var lastEmitTs=0;
function collectVideos(root,out){
  try{
    if(!root||!root.querySelectorAll)return;
    var vids=root.querySelectorAll('video');
    for(var i=0;i<vids.length;i++)out.push(vids[i]);
    var all=root.querySelectorAll('*');
    for(var j=0;j<all.length;j++){
      if(all[j].shadowRoot)collectVideos(all[j].shadowRoot,out);
    }
  }catch(e){}
}
function postState(v,evName){
  try{
    if(!v||!isFinite(v.duration)||v.duration<=30){
      if(evName!=='ended')return;
    }
    window.top.postMessage({
      __grinchtv_video:true,
      event:evName,
      currentTime:isFinite(v.currentTime)?v.currentTime:0,
      duration:isFinite(v.duration)?v.duration:0,
      ended:!!v.ended
    },'*');
  }catch(e){}
}
function hookVideo(v){
  if(!v||hooked.has(v))return;
  hooked.add(v);
  var imm=['loadedmetadata','canplay','playing','play','pause','seeked','ended'];
  for(var i=0;i<imm.length;i++){
    (function(evName){
      v.addEventListener(evName,function(){
        postState(v,evName);
      });
    })(imm[i]);
  }
  v.addEventListener('timeupdate',function(){
    var now=Date.now();
    if(now-lastEmitTs<2500)return;
    lastEmitTs=now;
    postState(v,'timeupdate');
  });
}
function scan(){
  var vids=[];collectVideos(document,vids);
  for(var i=0;i<vids.length;i++){
    hookVideo(vids[i]);
  }
}
if(typeof MutationObserver!=='undefined'){
  try{
    var mo=new MutationObserver(scan);
    mo.observe(document.documentElement||document,{childList:true,subtree:true});
  }catch(e){}
}
document.addEventListener('DOMContentLoaded',scan);
setInterval(scan,1000);
})();</script>"#
}

fn neutralize_blinkflux_html(
    html: &str,
    origin: &str,
    allowed_host: &str,
    sync_script: &str,
) -> String {
    let mut cleaned = strip_blinkflux_ad_scripts(html, allowed_host);
    cleaned = cleaned
        .replace("const PLAYER_SMARTLINK = true;", "const PLAYER_SMARTLINK = false;")
        .replace("const PLAYER_SMARTLINK = true", "const PLAYER_SMARTLINK = false")
        .replace("function triggerSmartlink() {", "function triggerSmartlink() { return;")
        .replace("function triggerSmartlink(){", "function triggerSmartlink(){return;")
        .replace(
            "function openTaggedSmartlink(raw) {",
            "function openTaggedSmartlink() { return; } function _disabledOpenTaggedSmartlink(raw) {",
        )
        .replace(
            "function openTaggedSmartlink(raw){",
            "function openTaggedSmartlink(){return;}function _disabledOpenTaggedSmartlink(raw){",
        )
        .replace("\"/api/v1/", &format!("\"{}/api/v1/", origin))
        .replace("'/api/v1/", &format!("'{}/api/v1/", origin))
        .replace("https://blinkflux.lol/go", "");

    // Also blank out any remaining `PLAYER_SMARTLINK  = true` with extra whitespace
    if let Some(pos) = cleaned.find("PLAYER_SMARTLINK") {
        let mut end = (pos + 40).min(cleaned.len());
        while end < cleaned.len() && !cleaned.is_char_boundary(end) {
            end += 1;
        }
        if let Some(eq) = cleaned[pos..end].find("true") {
            let start_true = pos + eq;
            cleaned.replace_range(start_true..start_true + 4, "false");
        }
    }

    let safe_host_json = serde_json::to_string(&allowed_host).unwrap_or_else(|_| "\"blinkflux.lol\"".to_string());
    let shield = format!(
        r#"<meta name="referrer" content="no-referrer"><base href="{origin}/"><script>(function(){{
try{{Object.defineProperty(window,'__BF_ADS_OFF',{{value:1,writable:false,configurable:false}});}}catch(e){{window.__BF_ADS_OFF=1;}}
try{{window.open=function(){{return null;}};window.alert=function(){{return true;}};window.confirm=function(){{return true;}};window.prompt=function(){{return null;}};}}catch(e){{}}
try{{var FakeNotif=function(){{}};FakeNotif.permission='denied';FakeNotif.requestPermission=function(){{return Promise.resolve('denied');}};Object.defineProperty(window,'Notification',{{value:FakeNotif,writable:false,configurable:false}});}}catch(e){{}}
try{{if(window.PushManager&&PushManager.prototype){{PushManager.prototype.subscribe=function(){{return Promise.reject(new Error('blocked'));}};}}}}catch(e){{}}
try{{if(navigator.serviceWorker){{navigator.serviceWorker.register=function(){{return Promise.reject(new Error('blocked'));}};}}}}catch(e){{}}
try{{document.write=function(){{}};document.writeln=function(){{}};}}catch(e){{}}
var ALLOWED=[{safe_host_json},'cdn.vidstack.io','cdn.jsdelivr.net','fonts.googleapis.com','fonts.gstatic.com','image.tmdb.org'];
var AD_RE=/(?:pgo99|autorepairworcester|tawk\.to|googletagmanager|blinkflux\.lol\/go|adsterra|popads|popcash|monetag|propellerads|hilltopads|galaksion|rollerads|richads|clickadu|exoclick|juicyads|trafficjunky|ero-advertising|revcontent|mgid|al5sm|acscdn|tsyndicate|magsrv|outbrain|taboola)/i;
function isHostAllowed(raw){{if(!raw)return true;try{{var s=String(raw);if(s.indexOf('data:')===0||s.indexOf('blob:')===0)return true;var u=new URL(s,document.baseURI||location.href);var h=u.hostname.toLowerCase();for(var i=0;i<ALLOWED.length;i++){{if(h===ALLOWED[i]||h.endsWith('.'+ALLOWED[i]))return true;}}return false;}}catch(e){{return false;}}}}
function shouldBlockNode(node){{if(!node||!node.tagName)return false;var tag=String(node.tagName).toUpperCase();if(tag==='SCRIPT'){{var src=String(node.src||(node.getAttribute&&node.getAttribute('src'))||'');if(src&&!isHostAllowed(src))return true;if(!src&&node.textContent&&AD_RE.test(node.textContent))return true;}}if(tag==='IFRAME'||tag==='OBJECT'||tag==='EMBED'){{var isrc=String(node.src||(node.getAttribute&&node.getAttribute('src'))||'');if(isrc&&!isHostAllowed(isrc))return true;if(!isrc)return true;}}if(tag==='A'){{var href=String(node.href||(node.getAttribute&&node.getAttribute('href'))||'');if(AD_RE.test(href))return true;}}return false;}}
try{{var oa=Node.prototype.appendChild;Node.prototype.appendChild=function(n){{if(shouldBlockNode(n))return n;return oa.apply(this,arguments);}};var oi=Node.prototype.insertBefore;Node.prototype.insertBefore=function(n){{if(shouldBlockNode(n))return n;return oi.apply(this,arguments);}};if(Element.prototype.append){{var ea=Element.prototype.append;Element.prototype.append=function(){{var k=[];for(var i=0;i<arguments.length;i++){{if(!shouldBlockNode(arguments[i]))k.push(arguments[i]);}}if(k.length)return ea.apply(this,k);}};}}if(Element.prototype.prepend){{var ep=Element.prototype.prepend;Element.prototype.prepend=function(){{var k=[];for(var i=0;i<arguments.length;i++){{if(!shouldBlockNode(arguments[i]))k.push(arguments[i]);}}if(k.length)return ep.apply(this,k);}};}}}}catch(e){{}}
try{{var ob=navigator.sendBeacon;if(ob){{navigator.sendBeacon=function(u){{if(!isHostAllowed(u)||AD_RE.test(String(u||'')))return true;return ob.apply(this,arguments);}};}}}}catch(e){{}}
try{{var oc=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){{var t=String(this.target||(this.getAttribute&&this.getAttribute('target'))||'').toLowerCase();var h=String(this.href||(this.getAttribute&&this.getAttribute('href'))||'');if(t==='_blank'||AD_RE.test(h)||h.indexOf('javascript:')===0)return;return oc.apply(this,arguments);}};}}catch(e){{}}
document.addEventListener('click',function(ev){{try{{var a=ev.target&&ev.target.closest?ev.target.closest('a'):null;if(a){{var t=String(a.target||a.getAttribute('target')||'').toLowerCase();var h=String(a.href||a.getAttribute('href')||'');if(t==='_blank'||AD_RE.test(h)){{ev.preventDefault();ev.stopImmediatePropagation();}}}}}}catch(e){{}}}},true);
function purgeInjectedAds(){{try{{var nodes=document.querySelectorAll('body > *');for(var i=0;i<nodes.length;i++){{var el=nodes[i];if(!el||!el.tagName)continue;var id=el.id||'';if(id==='player-wrap'||id==='video-container'||id==='ff-episodes-sidebar'||id==='ff-sidebar-backdrop'||id==='ff-site-refuse')continue;var tag=el.tagName.toUpperCase();if(tag==='SCRIPT'||tag==='STYLE'||tag==='LINK')continue;if(el.querySelector&&el.querySelector('media-player, video, #player-wrap, #video-container'))continue;var cs=window.getComputedStyle(el);if(cs.position==='fixed'||cs.position==='sticky'||parseInt(cs.zIndex||'0',10)>=1000||tag==='IFRAME'||tag==='INS'){{el.remove();}}}}}}catch(e){{}}}}
setInterval(purgeInjectedAds,500);document.addEventListener('DOMContentLoaded',purgeInjectedAds);
}})();</script>{sync_script}"#,
        origin = origin,
        safe_host_json = safe_host_json,
        sync_script = sync_script
    );

    let lower = cleaned.to_ascii_lowercase();
    if let Some(h_start) = lower.find("<head") {
        if let Some(rel_gt) = lower[h_start..].find('>') {
            let insert_at = h_start + rel_gt + 1;
            cleaned.insert_str(insert_at, &shield);
            return cleaned;
        }
    }
    format!("{}{}", shield, cleaned)
}

fn handle_blinkflux_player(req: Request, req_url: &Url, state: &AppState) {
    let mut base_raw = "https://blinkflux.lol/api/v1/index.php".to_string();
    let mut route = String::new();
    let mut api_key = String::new();
    let mut season = String::new();
    let mut episode = String::new();

    for (k, v) in req_url.query_pairs() {
        match k.as_ref() {
            "base" if !v.trim().is_empty() => base_raw = v.trim().to_string(),
            "route" => route = v.trim().to_string(),
            "api_key" => api_key = v.trim().to_string(),
            "season" => season = v.trim().to_string(),
            "episode" => episode = v.trim().to_string(),
            _ => {}
        }
    }

    if route.is_empty() || !is_allowed_blinkflux_route(&route) || api_key.is_empty() {
        respond_json_error(req, 400, "Paramètres BlinkFlux invalides");
        return;
    }

    let safe_base = match assert_safe_url(&base_raw) {
        Ok(u) => u,
        Err(e) => {
            respond_json_error(req, 400, &e);
            return;
        }
    };

    let origin = safe_base.origin().ascii_serialization();
    let allowed_host = safe_base
        .host_str()
        .unwrap_or("blinkflux.lol")
        .to_ascii_lowercase();

    let mut target = safe_base;
    {
        let mut qp = target.query_pairs_mut();
        qp.append_pair("route", &route);
        qp.append_pair("api_key", &api_key);
        if !season.is_empty() {
            qp.append_pair("season", &season);
        }
        if !episode.is_empty() {
            qp.append_pair("episode", &episode);
        }
    }

    let resp = match state
        .http_agent
        .get(target.as_str())
        .set(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        .set("Accept", "text/html,application/xhtml+xml,*/*;q=0.8")
        .set("Referer", "https://grinchtv.local/")
        .call()
    {
        Ok(r) => r,
        Err(_) => {
            let err_html = r#"<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">Impossible de charger BlinkFlux</p><p style="font-size:13px;color:#8d988c;margin:0">Réessayez ou basculez sur HeiwaStream.</p></div></body></html>"#;
            respond_bytes(req, 502, "text/html; charset=utf-8", Some("no-store"), err_html.as_bytes().to_vec());
            return;
        }
    };

    let bytes = match read_bounded(resp.into_reader(), 2 * 1024 * 1024) {
        Ok(b) => b,
        Err(_) => {
            respond_json_error(req, 502, "Réponse BlinkFlux invalide");
            return;
        }
    };

    let raw_html = String::from_utf8_lossy(&bytes);
    if raw_html.trim_start().starts_with('{') {
        let err_html = r#"<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">BlinkFlux temporairement indisponible</p><p style="font-size:13px;color:#8d988c;margin:0">Réessayez dans quelques instants ou basculez sur HeiwaStream.</p></div></body></html>"#;
        respond_bytes(req, 502, "text/html; charset=utf-8", Some("no-store"), err_html.as_bytes().to_vec());
        return;
    }

    let sync_script = build_proxy_video_tracker_script();
    let clean_html = neutralize_blinkflux_html(&raw_html, &origin, &allowed_host, sync_script);
    let data = clean_html.into_bytes();
    let len = data.len();
    let mut headers = Vec::new();
    if let Some(h) = make_header("Content-Type", "text/html; charset=utf-8") {
        headers.push(h);
    }
    if let Some(h) = make_header("Cache-Control", "no-store") {
        headers.push(h);
    }
    if let Some(h) = make_header("Referrer-Policy", "no-referrer") {
        headers.push(h);
    }
    let response = Response::new(StatusCode(200), headers, Cursor::new(data), Some(len), None);
    let _ = req.respond(response);
}

fn filter_scripts_with_predicate<F>(html: &str, mut keep_fn: F) -> String
where
    F: FnMut(&str, &str, &str) -> Option<String>,
{
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len());
    let mut cursor = 0usize;
    while cursor < html.len() {
        let Some(rel_open) = lower[cursor..].find("<script") else {
            out.push_str(&html[cursor..]);
            break;
        };
        let open_idx = cursor + rel_open;
        out.push_str(&html[cursor..open_idx]);
        let after_tag = open_idx + 7;
        let next_ch = html.as_bytes().get(after_tag).copied().unwrap_or(0);
        if next_ch != b' ' && next_ch != b'>' && next_ch != b'\t' && next_ch != b'\n' && next_ch != b'\r' {
            out.push_str(&html[open_idx..after_tag]);
            cursor = after_tag;
            continue;
        }
        let Some(rel_gt) = lower[after_tag..].find('>') else {
            out.push_str(&html[open_idx..]);
            break;
        };
        let gt_idx = after_tag + rel_gt;
        let Some(rel_close) = lower[gt_idx + 1..].find("</script>") else {
            out.push_str(&html[open_idx..]);
            break;
        };
        let close_start = gt_idx + 1 + rel_close;
        let close_end = close_start + "</script>".len();
        let attrs_orig = &html[after_tag..gt_idx];
        let body_orig = &html[gt_idx + 1..close_start];
        if let Some(replacement) = keep_fn(&html[open_idx..close_end], attrs_orig, body_orig) {
            out.push_str(&replacement);
        }
        cursor = close_end;
    }
    out
}

fn extract_attr_src(attrs: &str) -> Option<String> {
    let lower = attrs.to_ascii_lowercase();
    let pos = lower.find("src=")?;
    let rest = attrs[pos + 4..].trim_start();
    let quote = rest.as_bytes().first().copied().unwrap_or(0);
    if quote == b'"' || quote == b'\'' {
        rest[1..].split(quote as char).next().map(|s| s.to_string())
    } else {
        rest.split_whitespace().next().map(|s| s.to_string())
    }
}

fn insert_after_head(mut html: String, injection: &str) -> String {
    let lower = html.to_ascii_lowercase();
    if let Some(h_start) = lower.find("<head") {
        if let Some(rel_gt) = lower[h_start..].find('>') {
            let insert_at = h_start + rel_gt + 1;
            html.insert_str(insert_at, injection);
            return html;
        }
    }
    format!("{}{}", injection, html)
}

fn handle_moviez_player(req: Request, req_url: &Url, state: &AppState) {
    let mut media_type = "movie".to_string();
    let mut media_id = String::new();
    let mut season = "1".to_string();
    let mut episode = "1".to_string();
    for (k, v) in req_url.query_pairs() {
        match k.as_ref() {
            "type" if !v.trim().is_empty() => media_type = v.trim().to_string(),
            "id" => media_id = v.trim().to_string(),
            "season" if !v.trim().is_empty() && v.trim().bytes().all(|b| b.is_ascii_digit()) => season = v.trim().to_string(),
            "episode" if !v.trim().is_empty() && v.trim().bytes().all(|b| b.is_ascii_digit()) => episode = v.trim().to_string(),
            _ => {}
        }
    }
    if (media_type != "movie" && media_type != "tv") || media_id.is_empty() || !media_id.bytes().all(|b| b.is_ascii_digit()) {
        respond_json_error(req, 400, "Paramètres Moviez invalides");
        return;
    }

    let virtual_path = if media_type == "movie" {
        format!("/{}?lang=vf&color=22c55e&hide=speed,settings", media_id)
    } else {
        format!("/serie/{}/{}/{}?next=1&lang=vf&color=22c55e&hide=speed,settings", media_id, season, episode)
    };
    let upstream_url = format!("https://api.moviez.ac{}", virtual_path);

    let resp = match state
        .http_agent
        .get(&upstream_url)
        .set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .set("Accept", "text/html,application/xhtml+xml,*/*;q=0.8")
        .set("Referer", "https://api.moviez.ac/")
        .call()
    {
        Ok(r) => r,
        Err(_) => {
            let err_html = r#"<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><p>Titre indisponible sur Moviez.</p></body></html>"#;
            respond_bytes(req, 502, "text/html; charset=utf-8", Some("no-store"), err_html.as_bytes().to_vec());
            return;
        }
    };

    let bytes = match read_bounded(resp.into_reader(), 2 * 1024 * 1024) {
        Ok(b) => b,
        Err(_) => {
            respond_json_error(req, 502, "Réponse Moviez invalide");
            return;
        }
    };
    let raw_html = String::from_utf8_lossy(&bytes);
    if !raw_html.contains("window.P2") {
        let err_html = r#"<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><p>Titre indisponible sur Moviez.</p></body></html>"#;
        respond_bytes(req, 404, "text/html; charset=utf-8", Some("no-store"), err_html.as_bytes().to_vec());
        return;
    }

    let mut cleaned = filter_scripts_with_predicate(&raw_html, |full, attrs, body| {
        if let Some(src) = extract_attr_src(attrs) {
            if src.starts_with("/anime/static/") || src.starts_with("/player2/static/") {
                return Some(full.to_string());
            }
            return None;
        }
        if body.contains("window.P2") && !body.contains("plausible") {
            return Some(full.to_string());
        }
        None
    });

    if media_type == "tv" {
        if let Ok(next_ep_num) = episode.parse::<u32>() {
            let next_proxy = format!("/api/moviez/player?type=tv&id={}&season={}&episode={}", media_id, season, next_ep_num + 1);
            if let Some(dn_pos) = cleaned.find("data-next=\"") {
                if let Some(end_q) = cleaned[dn_pos + 11..].find('"') {
                    let old_val = &cleaned[dn_pos + 11..dn_pos + 11 + end_q];
                    if old_val.starts_with("/serie/") {
                        cleaned.replace_range(dn_pos + 11..dn_pos + 11 + end_q, &next_proxy);
                    }
                }
            }
        }
    }

    let vpath_json = serde_json::to_string(&virtual_path).unwrap_or_else(|_| "\"/\"".to_string());
    let sync_script = build_proxy_video_tracker_script();
    let shield = format!(
        r#"<meta name="referrer" content="no-referrer"><base href="https://api.moviez.ac/"><script>(function(){{
try{{
  var origReplace=History.prototype.replaceState;
  var origPush=History.prototype.pushState;
  function normStateUrl(u){{
    if(typeof u!=='string'||!u)return u;
    try{{
      if(u.indexOf('http://')===0||u.indexOf('https://')===0){{
        var pu=new URL(u);
        return pu.origin===location.origin?u:(location.origin+pu.pathname+pu.search+pu.hash);
      }}
      return new URL(u,location.origin+'/').href;
    }}catch(e){{return u;}}
  }}
  History.prototype.replaceState=function(s,t,u){{return origReplace.call(this,s,t,normStateUrl(u));}};
  History.prototype.pushState=function(s,t,u){{return origPush.call(this,s,t,normStateUrl(u));}};
  history.replaceState(null,'',{vpath});
}}catch(e){{}}
try{{window.open=function(){{return null;}};window.alert=function(){{return true;}};window.confirm=function(){{return true;}};window.prompt=function(){{return null;}};}}catch(e){{}}
try{{var FakeNotif=function(){{}};FakeNotif.permission='denied';FakeNotif.requestPermission=function(){{return Promise.resolve('denied');}};Object.defineProperty(window,'Notification',{{value:FakeNotif,writable:false,configurable:false}});}}catch(e){{}}
try{{if(window.PushManager&&PushManager.prototype){{PushManager.prototype.subscribe=function(){{return Promise.reject(new Error('blocked'));}};}}}}catch(e){{}}
try{{if(navigator.serviceWorker){{navigator.serviceWorker.register=function(){{return Promise.reject(new Error('blocked'));}};}}}}catch(e){{}}
try{{document.write=function(){{}};document.writeln=function(){{}};}}catch(e){{}}
var ALLOWED=['api.moviez.ac','moviez.ac','cdn.jsdelivr.net','www.gstatic.com','image.tmdb.org'];try{{if(location.hostname)ALLOWED.push(location.hostname.toLowerCase());}}catch(e){{}}
var AD_RE=/(?:fozekikikiminu|essencereferencetummy|uqload\.vc\/js|plausible|pgo99|monetag|acscdn|popads|adsterra)/i;
function isHostAllowed(raw){{if(!raw)return true;try{{var s=String(raw);if(s.indexOf('data:')===0||s.indexOf('blob:')===0)return true;var u=new URL(s,document.baseURI||location.href);var h=u.hostname.toLowerCase();for(var i=0;i<ALLOWED.length;i++){{if(h===ALLOWED[i]||h.endsWith('.'+ALLOWED[i]))return true;}}return false;}}catch(e){{return false;}}}}
function shouldBlockNode(node){{if(!node||!node.tagName)return false;var t=String(node.tagName).toUpperCase();if(t==='SCRIPT'){{var s=String(node.src||'');if(s&&(!isHostAllowed(s)||AD_RE.test(s)))return true;if(!s&&node.textContent&&AD_RE.test(node.textContent))return true;}}if(t==='IFRAME'||t==='OBJECT'||t==='EMBED'){{var i=String(node.src||'');if(!i||!isHostAllowed(i))return true;}}return false;}}
try{{var oa=Node.prototype.appendChild;Node.prototype.appendChild=function(n){{return shouldBlockNode(n)?n:oa.apply(this,arguments);}};var oi=Node.prototype.insertBefore;Node.prototype.insertBefore=function(n){{return shouldBlockNode(n)?n:oi.apply(this,arguments);}};}}catch(e){{}}
try{{var origFetch=window.fetch;if(origFetch){{window.fetch=function(input,init){{var u=typeof input==='string'?input:(input&&input.url?input.url:'');if(u&&/(?:^|api\.moviez\.ac)\/api\/v2\/stream/i.test(u)){{return origFetch.call(window,location.origin+'/api/moviez/stream',init);}}return origFetch.apply(window,arguments);}};}}}}catch(e){{}}
setInterval(function(){{try{{var els=document.querySelectorAll('body > *');for(var i=0;i<els.length;i++){{var e=els[i];if(!e||e.id==='p2'||(e.classList&&e.classList.contains('p2'))||e.tagName==='SCRIPT'||e.tagName==='STYLE'||e.tagName==='LINK')continue;if(e.querySelector&&e.querySelector('video,#p2'))continue;var cs=getComputedStyle(e);if(cs.position==='fixed'||cs.position==='sticky'||parseInt(cs.zIndex||'0',10)>=1000||e.tagName==='IFRAME'||e.tagName==='INS')e.remove();}}}}catch(e){{}}}},500);
}})();</script>{sync_script}"#,
        vpath = vpath_json,
        sync_script = sync_script
    );

    let final_html = insert_after_head(cleaned, &shield);
    let data = final_html.into_bytes();
    let len = data.len();
    let mut headers = Vec::new();
    if let Some(h) = make_header("Content-Type", "text/html; charset=utf-8") { headers.push(h); }
    if let Some(h) = make_header("Cache-Control", "no-store") { headers.push(h); }
    if let Some(h) = make_header("Referrer-Policy", "no-referrer") { headers.push(h); }
    let response = Response::new(StatusCode(200), headers, Cursor::new(data), Some(len), None);
    let _ = req.respond(response);
}

fn load_env_var(name: &str) -> Option<String> {
    if let Ok(val) = std::env::var(name) {
        let trimmed = val.trim().trim_matches('"').trim_matches('\'');
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(".env"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join(".env"));
    }

    for path in candidates {
        if let Ok(content) = fs::read_to_string(&path) {
            for line in content.lines() {
                let line = line.trim();
                if let Some(rest) = line.strip_prefix(name) {
                    let rest = rest.trim_start();
                    if let Some(val) = rest.strip_prefix('=') {
                        let cleaned = val.trim().trim_matches('"').trim_matches('\'');
                        if !cleaned.is_empty() {
                            return Some(cleaned.to_string());
                        }
                    }
                }
            }
        }
    }

    None
}

fn validated_discord_webhook_url() -> Option<String> {
    let raw = load_env_var("DISCORD_WEBHOOK_URL")?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = Url::parse(trimmed).ok()?;
    if parsed.scheme() != "https" {
        return None;
    }
    let host = parsed.host_str()?.to_ascii_lowercase();
    if host != "discord.com"
        && host != "discordapp.com"
        && host != "canary.discord.com"
        && host != "ptb.discord.com"
    {
        return None;
    }
    if !parsed.path().starts_with("/api/webhooks/") {
        return None;
    }
    Some(parsed.to_string())
}

fn format_episode_ranges_rs(episodes: &[u64]) -> String {
    if episodes.is_empty() {
        return String::new();
    }
    let mut parts: Vec<String> = Vec::new();
    let mut start = episodes[0];
    let mut end = episodes[0];
    for &ep in &episodes[1..] {
        if ep == end + 1 {
            end = ep;
        } else {
            if start == end {
                parts.push(format!("E{}", start));
            } else {
                parts.push(format!("E{}–E{}", start, end));
            }
            start = ep;
            end = ep;
        }
    }
    if start == end {
        parts.push(format!("E{}", start));
    } else {
        parts.push(format!("E{}–E{}", start, end));
    }
    parts.join(", ")
}

fn handle_discord_status(req: Request) {
    let body = serde_json::json!({
        "configured": validated_discord_webhook_url().is_some()
    })
    .to_string()
    .into_bytes();
    respond_bytes(req, 200, "application/json; charset=utf-8", Some("no-store"), body);
}

fn handle_discord_request(mut req: Request, state: &AppState) {
    if req.method().as_str() != "POST" {
        respond_json_error(req, 405, "Méthode non autorisée");
        return;
    }
    let Some(webhook_url) = validated_discord_webhook_url() else {
        let body = serde_json::json!({
            "ok": false,
            "configured": false,
            "error": "L'envoi automatique des demandes n'est pas encore configuré."
        })
        .to_string()
        .into_bytes();
        respond_bytes(req, 503, "application/json; charset=utf-8", Some("no-store"), body);
        return;
    };

    let mut raw_body = String::new();
    let _ = req.as_reader().take(16 * 1024).read_to_string(&mut raw_body);
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw_body) else {
        respond_json_error(req, 400, "JSON invalide");
        return;
    };

    let kind = val.get("kind").and_then(|v| v.as_str()).unwrap_or("");
    let media_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let tmdb_id = val.get("tmdbId").and_then(|v| v.as_u64()).unwrap_or(0);
    let title = val
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .replace("@everyone", "@\u{200b}everyone")
        .replace("@here", "@\u{200b}here")
        .trim()
        .chars()
        .take(160)
        .collect::<String>();
    let year = val
        .get("year")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_ascii_digit())
        .take(4)
        .collect::<String>();
    let is_anime = val.get("isAnime").and_then(|v| v.as_bool()).unwrap_or(false);
    let release_fr = val
        .get("releaseDateFr")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(32)
        .collect::<String>();
    let note = val
        .get("note")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .replace("@everyone", "@\u{200b}everyone")
        .replace("@here", "@\u{200b}here")
        .trim()
        .chars()
        .take(300)
        .collect::<String>();
    let poster_url = val
        .get("posterUrl")
        .and_then(|v| v.as_str())
        .and_then(|s| Url::parse(s.trim()).ok())
        .filter(|u| {
            u.scheme() == "https"
                && u.host_str().map(|h| h.eq_ignore_ascii_case("image.tmdb.org")).unwrap_or(false)
                && u.path().starts_with("/t/p/")
        })
        .map(|u| u.to_string());

    if (kind != "media" && kind != "episodes")
        || (media_type != "movie" && media_type != "tv")
        || tmdb_id == 0
        || tmdb_id > 99_999_999
        || title.is_empty()
    {
        respond_json_error(req, 400, "Données de demande invalides");
        return;
    }

    let mut season_num: u64 = 0;
    let mut episodes: Vec<u64> = Vec::new();
    if kind == "episodes" {
        if media_type != "tv" {
            respond_json_error(req, 400, "Réservé aux séries et animes");
            return;
        }
        season_num = val.get("season").and_then(|v| v.as_u64()).unwrap_or(0);
        if season_num == 0 || season_num > 5000 {
            respond_json_error(req, 400, "Saison invalide");
            return;
        }
        if let Some(arr) = val.get("episodes").and_then(|v| v.as_array()) {
            for item in arr {
                if let Some(n) = item.as_u64() {
                    if n >= 1 && n <= 5000 && !episodes.contains(&n) {
                        episodes.push(n);
                    }
                }
            }
        }
        episodes.sort_unstable();
        episodes.truncate(50);
        if episodes.is_empty() {
            respond_json_error(req, 400, "Aucun épisode sélectionné");
            return;
        }
    }

    let type_label = if media_type == "movie" {
        "Film"
    } else if is_anime {
        "Anime"
    } else {
        "Série"
    };
    let type_phrase = if media_type == "movie" {
        "ce film"
    } else if is_anime {
        "cet anime"
    } else {
        "cette série"
    };
    let tmdb_url = format!("https://www.themoviedb.org/{}/{}", media_type, tmdb_id);

    let mut fields = vec![serde_json::json!({ "name": "Type", "value": type_label, "inline": true })];
    if !year.is_empty() {
        fields.push(serde_json::json!({ "name": "Année", "value": year, "inline": true }));
    }
    fields.push(serde_json::json!({ "name": "TMDB ID", "value": tmdb_id.to_string(), "inline": true }));
    if kind == "episodes" {
        fields.push(serde_json::json!({ "name": "Saison", "value": format!("Saison {}", season_num), "inline": true }));
        fields.push(serde_json::json!({
            "name": format!("Épisodes manquants ({})", episodes.len()),
            "value": format_episode_ranges_rs(&episodes),
            "inline": true
        }));
    }
    if !release_fr.is_empty() {
        fields.push(serde_json::json!({ "name": "Sortie France", "value": release_fr, "inline": true }));
    }
    fields.push(serde_json::json!({ "name": "Fiche TMDB", "value": format!("[Ouvrir sur TMDB]({})", tmdb_url), "inline": false }));
    if !note.is_empty() {
        fields.push(serde_json::json!({ "name": "Précision", "value": note, "inline": false }));
    }

    let embed_title = if kind == "episodes" {
        format!("Épisodes manquants : {} — Saison {}", title, season_num)
    } else {
        format!("Ajoute {} : {}", type_phrase, title)
    };
    let embed_desc = if kind == "episodes" {
        format!(
            "Demande d'ajout des épisodes **{}** (sortie France passée) pour {} dans **GrinchTV**.",
            format_episode_ranges_rs(&episodes),
            type_phrase
        )
    } else {
        format!(
            "Aucune source disponible actuellement (date de sortie France passée). Merci d'ajouter {} dans **GrinchTV**.",
            type_phrase
        )
    };

    let mut embed = serde_json::json!({
        "title": embed_title,
        "url": tmdb_url,
        "description": embed_desc,
        "color": if kind == "episodes" { 0xe3b341 } else { 0x65c429 },
        "fields": fields,
        "footer": { "text": "GrinchTV · #demande-film-series-animes" }
    });
    if let Some(p_url) = poster_url {
        embed["image"] = serde_json::json!({ "url": p_url });
    }

    let payload = serde_json::json!({
        "username": "GrinchTV Demandes",
        "allowed_mentions": { "parse": [] },
        "embeds": [embed]
    })
    .to_string();

    match state
        .http_agent
        .post(&webhook_url)
        .set("Content-Type", "application/json")
        .send_string(&payload)
    {
        Ok(r) if r.status() >= 200 && r.status() < 300 => {
            let body = serde_json::json!({ "ok": true, "configured": true })
                .to_string()
                .into_bytes();
            respond_bytes(req, 200, "application/json; charset=utf-8", Some("no-store"), body);
        }
        Ok(r) => {
            let body = serde_json::json!({
                "ok": false,
                "configured": true,
                "error": format!("L'envoi de la demande a été refusé ({}).", r.status())
            })
            .to_string()
            .into_bytes();
            respond_bytes(req, 502, "application/json; charset=utf-8", Some("no-store"), body);
        }
        Err(_) => {
            respond_json_error(req, 502, "Impossible d'envoyer la demande pour le moment.");
        }
    }
}

fn handle_moviez_stream(mut req: Request, state: &AppState) {
    let mut raw_body = String::new();
    let _ = req.as_reader().take(32 * 1024).read_to_string(&mut raw_body);
    let token = serde_json::from_str::<serde_json::Value>(&raw_body)
        .ok()
        .and_then(|v| v.get("t").and_then(|t| t.as_str()).map(|s| s.trim().to_string()))
        .unwrap_or_default();
    if token.is_empty() || token.len() > 1024 {
        respond_json_error(req, 400, "Jeton Moviez invalide");
        return;
    }
    let payload = serde_json::json!({ "t": token }).to_string();
    let resp = match state
        .http_agent
        .post("https://api.moviez.ac/api/v2/stream")
        .set("Content-Type", "application/json")
        .set("Accept", "application/json")
        .set("Origin", "https://api.moviez.ac")
        .set("Referer", "https://api.moviez.ac/")
        .set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .send_string(&payload)
    {
        Ok(r) => r,
        Err(_) => {
            respond_json_error(req, 502, "Impossible de récupérer le flux Moviez");
            return;
        }
    };
    let status = resp.status();
    let bytes = read_bounded(resp.into_reader(), 512 * 1024).unwrap_or_else(|_| b"{}".to_vec());
    respond_bytes(req, status, "application/json; charset=utf-8", Some("no-store"), bytes);
}



fn load_app_icon() -> Option<Icon> {
    let png_bytes = include_bytes!("../../electron/icon.png");
    let img = image::load_from_memory(png_bytes).ok()?.into_rgba8();
    let (w, h) = img.dimensions();
    Icon::from_rgba(img.into_raw(), w, h).ok()
}

const VIDEO_TRACKER_JS: &str = r###"(function () {
  if (window.top === window) return;
  if (window.__grinchtv_tracker_installed) return;
  window.__grinchtv_tracker_installed = true;
  var TOP_ORIGIN = '__TOP_ORIGIN__';

  try {
    Object.defineProperty(window, '__BF_ADS_OFF', {
      value: true,
      writable: false,
      configurable: false
    });
  } catch (_) {
    try { window.__BF_ADS_OFF = true; } catch (__) {}
  }

  try {
    window.open = function () { return null; };
    window.alert = function () { return true; };
    window.confirm = function () { return true; };
    window.prompt = function () { return null; };
  } catch (_) {}

  // Broad blocker for third-party popups, in-page push ads, ad scripts, smartlinks, and fake captcha overlays
  var AD_PATTERNS = /(?:blinkflux\.lol\/go|pgo99\.com|autorepairworcester\.com|tawk\.to|adtraction|adsterra|popads|popcash|juicyads|exoclick|trafficjunky|onclick|clickadu|monetag|propellerads|hilltopads|galaksion|rollerads|richads|al5sm|acscdn|tsyndicate|magsrv|ero-advertising|revcontent|mgid|outbrain|taboola)/i;

  try {
    var FakeNotif = function () {};
    FakeNotif.permission = 'denied';
    FakeNotif.requestPermission = function () { return Promise.resolve('denied'); };
    Object.defineProperty(window, 'Notification', { value: FakeNotif, writable: false, configurable: false });
  } catch (_) {}

  try {
    var origAnchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      var target = String(this.getAttribute && this.getAttribute('target') || this.target || '').toLowerCase();
      var href = String(this.href || (this.getAttribute && this.getAttribute('href')) || '');
      if (target === '_blank' || AD_PATTERNS.test(href) || href.indexOf('javascript:') === 0) {
        return;
      }
      return origAnchorClick.apply(this, arguments);
    };
  } catch (_) {}

  document.addEventListener('click', function (ev) {
    try {
      var el = ev.target && ev.target.closest ? ev.target.closest('a') : null;
      if (!el) return;
      var target = String(el.getAttribute('target') || el.target || '').toLowerCase();
      var href = String(el.href || el.getAttribute('href') || '');
      if (target === '_blank' || AD_PATTERNS.test(href)) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }
    } catch (_) {}
  }, true);

  try {
    var origAppend = Node.prototype.appendChild;
    Node.prototype.appendChild = function (node) {
      if (node) {
        var tag = String(node.tagName || '').toUpperCase();
        var src = String(node.src || node.href || node.className || node.id || '');
        if ((tag === 'SCRIPT' || tag === 'IFRAME' || tag === 'DIV') && AD_PATTERNS.test(src)) {
          return node;
        }
      }
      return origAppend.apply(this, arguments);
    };
    var origInsert = Node.prototype.insertBefore;
    Node.prototype.insertBefore = function (node) {
      if (node) {
        var tag = String(node.tagName || '').toUpperCase();
        var src = String(node.src || node.href || node.className || node.id || '');
        if ((tag === 'SCRIPT' || tag === 'IFRAME' || tag === 'DIV') && AD_PATTERNS.test(src)) {
          return node;
        }
      }
      return origInsert.apply(this, arguments);
    };
  } catch (_) {}

  // Periodic cleaner to hide injected popups, push banners, and fake captcha overlays without auto-clicking them
  setInterval(function () {
    try {
      var els = document.querySelectorAll('div, iframe, modal, overlay');
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (!el || !el.getBoundingClientRect) continue;
        if (el.id === 'player-wrap' || el.id === 'video-container' || el.id === 'ff-episodes-sidebar') continue;
        if (el.querySelector && el.querySelector('video, media-player')) continue;
        var text = String(el.innerText || el.textContent || '').toLowerCase();
        if (/robot|captcha|cliquez ici pour continuer|smartlink|salut voisin|l[èe]che moi|km\s*\)/i.test(text)) {
          var rect = el.getBoundingClientRect();
          if (rect.width > 120 && rect.height > 40) {
            el.style.display = 'none';
          }
        }
      }
    } catch (_) {}
  }, 700);

  var lastHref = '';
  var lastEmitTs = 0;
  var endedKey = '';
  var hookedVideos = new WeakSet();

  function send(payload) {
    try {
      window.top.postMessage(payload, TOP_ORIGIN);
    } catch (_) {}
  }

  function reportRoute() {
    try {
      var href = String(location.href || '');
      if (href === lastHref) return;
      lastHref = href;
      var m = String(location.pathname || '').match(/\/embed\/tv\/(\d+)\/(\d+)\/(\d+)/i);
      var rSeason = 0;
      var rEpisode = 0;
      if (!m) {
        var searchDecoded = '';
        try { searchDecoded = decodeURIComponent(String(location.search || '')); } catch (_) { searchDecoded = String(location.search || ''); }
        m = searchDecoded.match(/route=\/?series\/(\d+)\/?player/i);
        if (m) {
          var sm = searchDecoded.match(/[?&]season=(\d+)/i);
          var em = searchDecoded.match(/[?&]episode=(\d+)/i);
          if (sm) rSeason = Number(sm[1]);
          if (em) rEpisode = Number(em[1]);
        }
      }
      if (m) {
        send({
          __grinchtv_route: true,
          tmdbId: Number(m[1]),
          season: rSeason || Number(m[2]) || 1,
          episode: rEpisode || Number(m[3]) || 1
        });
      }
    } catch (_) {}
  }

  function collectVideos(root, out) {
    if (!root || !root.querySelectorAll) return;
    var vids = root.querySelectorAll('video');
    for (var i = 0; i < vids.length; i++) {
      out.push(vids[i]);
    }
    var all = root.querySelectorAll('*');
    for (var j = 0; j < all.length; j++) {
      if (all[j].shadowRoot) {
        collectVideos(all[j].shadowRoot, out);
      }
    }
  }

  function getActiveVideo() {
    var vids = [];
    collectVideos(document, vids);
    if (vids.length === 0) return null;
    var best = null;
    var bestScore = -1;
    for (var i = 0; i < vids.length; i++) {
      var v = vids[i];
      var dur = Number(v.duration);
      var rect = v.getBoundingClientRect ? v.getBoundingClientRect() : { width: 0, height: 0 };
      var area = Math.max(0, rect.width) * Math.max(0, rect.height);
      var valid = isFinite(dur) && dur > 30 ? 1 : 0;
      var score = valid * 10000000 + area + (v.paused ? 0 : 50000);
      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }



  function emitVideo(v, eventName, force) {
    if (!v) return;
    var dur = Number(v.duration);
    var cur = Number(v.currentTime);
    var isEnded = Boolean(v.ended || eventName === 'ended' || (isFinite(dur) && dur > 30 && isFinite(cur) && cur / dur >= 0.9));
    if (!isEnded && (!isFinite(dur) || dur <= 30)) return;
    if (!isFinite(cur) || cur < 0) cur = 0;
    var now = Date.now();
    if (!force && !isEnded && now - lastEmitTs < 1500) return;
    var vKey = String(v.currentSrc || location.href) + ':' + Math.round(isFinite(dur) ? dur : 0);
    if (isEnded && endedKey === vKey && eventName !== 'ended') return;
    if (isEnded) endedKey = vKey;
    lastEmitTs = now;
    send({
      __grinchtv_video: true,
      event: isEnded ? 'ended' : eventName,
      currentTime: cur,
      duration: isFinite(dur) ? dur : 0,
      paused: Boolean(v.paused),
      ended: isEnded,
      href: String(location.href || '')
    });
  }

  function onEvent(ev) {
    var target = ev.target;
    if (!target || target.tagName !== 'VIDEO') return;
    if (ev.type === 'loadedmetadata' || ev.type === 'canplay' || ev.type === 'playing') {
      emitVideo(target, 'ready', true);
      return;
    }
    var isImmediate = ev.type === 'pause' || ev.type === 'seeked' || ev.type === 'ended' || ev.type === 'play';
    emitVideo(target, ev.type, isImmediate);
  }

  var VIDEO_EVENTS = ['loadedmetadata', 'canplay', 'playing', 'play', 'pause', 'seeked', 'timeupdate', 'ended'];
  VIDEO_EVENTS.forEach(function (name) {
    document.addEventListener(name, onEvent, true);
  });

  function hookVideoElement(v) {
    if (!v || hookedVideos.has(v)) return;
    hookedVideos.add(v);
    VIDEO_EVENTS.forEach(function (name) {
      v.addEventListener(name, onEvent);
    });
  }

  reportRoute();
  setInterval(function () {
    reportRoute();
    var vids = [];
    collectVideos(document, vids);
    for (var i = 0; i < vids.length; i++) {
      hookVideoElement(vids[i]);
    }
    var v = getActiveVideo();
    if (v && (!v.paused || v.ended)) {
      emitVideo(v, v.ended ? 'ended' : 'timeupdate', false);
    }
  }, 1500);
})();"###;

fn bind_local_server() -> Server {
    for port in 47321u16..=47330u16 {
        let addr = format!("127.0.0.1:{}", port);
        if let Ok(server) = Server::http(&addr) {
            return server;
        }
    }
    Server::http("127.0.0.1:0").expect("Impossible de démarrer le serveur local")
}

fn main() -> wry::Result<()> {
    let agent = AgentBuilder::new()
        .timeout_connect(Duration::from_secs(8))
        .timeout(Duration::from_secs(12))
        .redirects(0)
        .build();

    let epg_agent = AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout(Duration::from_secs(90))
        .redirects(5)
        .build();

    let app_data_root = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("GrinchTV");
    let data_dir = app_data_root.join("WebView2");
    let _ = fs::create_dir_all(&data_dir);

    let app_updater = updater::Updater::new(app_data_root.clone());
    app_updater.start_check();

    let state = Arc::new(AppState {
        tmdb_key: load_tmdb_key(),
        http_agent: agent,
        epg_agent,
        epg_cache_path: app_data_root.join("epg-cache.json"),
        tmdb_cache: Mutex::new(HashMap::new()),
        epg_cache: Mutex::new(None),
        epg_fetch_lock: Mutex::new(()),
        updater: app_updater,
    });

    let server = Arc::new(bind_local_server());
    let port = server
        .server_addr()
        .to_ip()
        .expect("Adresse locale invalide")
        .port();

    {
        let server = Arc::clone(&server);
        let state = Arc::clone(&state);
        thread::spawn(move || {
            for request in server.incoming_requests() {
                let st = Arc::clone(&state);
                thread::spawn(move || handle_request(request, &st));
            }
        });
    }

    let event_loop = EventLoop::new();
    let icon = load_app_icon();
    let window = WindowBuilder::new()
        .with_title("GrinchTV")
        .with_maximized(true)
        .with_window_icon(icon)
        .build(&event_loop)
        .expect("Impossible de créer la fenêtre");

    let mut web_context = WebContext::new(Some(data_dir));

    let local_url = format!("http://127.0.0.1:{}", port);
    let tracker_js = VIDEO_TRACKER_JS.replace("__TOP_ORIGIN__", &local_url);
    let webview = WebViewBuilder::with_web_context(&mut web_context)
        .with_url(&local_url)
        .with_background_color((7, 9, 7, 255))
        .with_autoplay(true)
        .with_initialization_script(&tracker_js)
        .with_new_window_req_handler(|_url| false)
        .build(&window)?;

    event_loop.run(move |event, _, control_flow| {
        let _keep_webview = &webview;
        *control_flow = ControlFlow::Wait;

        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                *control_flow = ControlFlow::Exit;
            }
            Event::WindowEvent {
                event: WindowEvent::KeyboardInput { event: key_event, .. },
                ..
            } => {
                if key_event.physical_key == KeyCode::F11
                    && key_event.state == ElementState::Pressed
                {
                    let is_fs = window.fullscreen().is_some();
                    window.set_fullscreen(if is_fs {
                        None
                    } else {
                        Some(Fullscreen::Borderless(None))
                    });
                }
            }
            _ => (),
        }
    });
}

use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use ureq::{Agent, AgentBuilder, Error as UreqError};
use url::Url;

pub const GITHUB_OWNER: &str = "donovanbrtntv-beep";
pub const GITHUB_REPO: &str = "GrinchTV-APP-v2";
pub const COMPILED_VERSION_TAG: &str = env!("GRINCHTV_VERSION");

const MAX_RELEASE_JSON_BYTES: usize = 2 * 1024 * 1024;
const MAX_EXE_BYTES: u64 = 250 * 1024 * 1024;
const MIN_EXE_BYTES: u64 = 500 * 1024;

#[derive(Clone, Serialize, Deserialize)]
pub struct ReleaseNotes {
    pub tag: String,
    #[serde(rename = "previousTag", skip_serializing_if = "Option::is_none")]
    pub previous_tag: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub body: String,
    #[serde(rename = "publishedAt", skip_serializing_if = "Option::is_none")]
    pub published_at: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct UpdateStatus {
    #[serde(rename = "currentTag")]
    pub current_tag: String,
    #[serde(rename = "latestTag")]
    pub latest_tag: Option<String>,
    /// "idle" | "checking" | "downloading" | "applying" | "up_to_date" | "error"
    pub state: String,
    pub progress: u8,
    #[serde(rename = "releaseNotes", skip_serializing_if = "Option::is_none")]
    pub release_notes: Option<ReleaseNotes>,
    #[serde(rename = "latestReleaseNotes", skip_serializing_if = "Option::is_none")]
    pub latest_release_notes: Option<ReleaseNotes>,
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct InstalledReleaseManifest {
    tag: String,
    #[serde(rename = "exePath")]
    exe_path: String,
    #[serde(rename = "exeSize")]
    exe_size: u64,
}

#[derive(Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    published_at: Option<String>,
    assets: Option<Vec<GithubAsset>>,
}

pub struct Updater {
    app_data_root: PathBuf,
    manifest_path: PathBuf,
    pending_notes_path: PathBuf,
    status: Mutex<UpdateStatus>,
    running: AtomicBool,
}

fn normalize_tag(raw: &str) -> String {
    let trimmed = raw.trim().to_ascii_lowercase();
    if let Some(rest) = trimmed.strip_prefix('v') {
        if rest.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false) {
            return rest.to_string();
        }
    }
    trimmed
}

fn same_tag(a: &str, b: &str) -> bool {
    let na = normalize_tag(a);
    let nb = normalize_tag(b);
    !na.is_empty() && na == nb
}

fn is_trusted_github_url(url: &Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let host = match url.host_str() {
        Some(h) => h.to_ascii_lowercase(),
        None => return false,
    };
    host == "github.com"
        || host == "api.github.com"
        || host == "objects.githubusercontent.com"
        || host == "release-assets.githubusercontent.com"
        || host.ends_with(".githubusercontent.com")
}

fn fetch_trusted_github(
    agent: &Agent,
    start_url: &Url,
    accept: &str,
) -> Result<ureq::Response, String> {
    if !is_trusted_github_url(start_url) {
        return Err("Source de mise à jour non autorisée".to_string());
    }
    let mut current = start_url.clone();
    for _ in 0..=6 {
        let res = agent
            .get(current.as_str())
            .set("User-Agent", &format!("GrinchTV-Desktop/{}", COMPILED_VERSION_TAG))
            .set("Accept", accept)
            .call();

        match res {
            Ok(resp) => {
                let status = resp.status();
                if (300..400).contains(&status) {
                    if let Some(loc) = resp.header("location") {
                        let next = current
                            .join(loc)
                            .map_err(|_| "Redirection invalide".to_string())?;
                        if !is_trusted_github_url(&next) {
                            return Err("Redirection vers un domaine non autorisé".to_string());
                        }
                        current = next;
                        continue;
                    }
                }
                return Ok(resp);
            }
            Err(UreqError::Status(code, resp)) => {
                if (300..400).contains(&code) {
                    if let Some(loc) = resp.header("location") {
                        let next = current
                            .join(loc)
                            .map_err(|_| "Redirection invalide".to_string())?;
                        if !is_trusted_github_url(&next) {
                            return Err("Redirection vers un domaine non autorisé".to_string());
                        }
                        current = next;
                        continue;
                    }
                }
                if code == 404 {
                    return Err("Aucune mise à jour publiée pour le moment.".to_string());
                }
                return Err(format!("Serveur de mise à jour indisponible (HTTP {})", code));
            }
            Err(UreqError::Transport(t)) => {
                return Err(format!("Réseau indisponible : {}", t));
            }
        }
    }
    Err("Trop de redirections serveur".to_string())
}

fn select_windows_exe_asset(assets: &[GithubAsset]) -> Option<&GithubAsset> {
    if let Some(exact) = assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("GrinchTV-App.exe"))
    {
        return Some(exact);
    }
    if let Some(named) = assets.iter().find(|a| {
        let lower = a.name.to_ascii_lowercase();
        lower.ends_with(".exe") && lower.contains("grinch")
    }) {
        return Some(named);
    }
    assets
        .iter()
        .find(|a| a.name.to_ascii_lowercase().ends_with(".exe"))
}

fn read_current_exe_info() -> Option<(PathBuf, u64)> {
    let exe_path = std::env::current_exe().ok()?;
    let size = fs::metadata(&exe_path).ok()?.len();
    Some((exe_path, size))
}

fn paths_equal(a: &str, b: &Path) -> bool {
    let b_str = b.to_string_lossy();
    #[cfg(windows)]
    {
        a.eq_ignore_ascii_case(&b_str)
    }
    #[cfg(not(windows))]
    {
        a == b_str
    }
}

fn resolve_current_tag(manifest_path: &Path) -> String {
    if let (Some((exe_path, exe_size)), Ok(raw)) =
        (read_current_exe_info(), fs::read_to_string(manifest_path))
    {
        if let Ok(manifest) = serde_json::from_str::<InstalledReleaseManifest>(&raw) {
            if !manifest.tag.trim().is_empty()
                && manifest.exe_size == exe_size
                && paths_equal(&manifest.exe_path, &exe_path)
            {
                return manifest.tag.trim().to_string();
            }
        }
    }
    COMPILED_VERSION_TAG.to_string()
}

fn cleanup_stale_update_file(app_data_root: &Path) {
    if let Ok(exe_path) = std::env::current_exe() {
        let mut legacy_name = exe_path
            .file_name()
            .map(|n| n.to_os_string())
            .unwrap_or_else(|| "GrinchTV-App.exe".into());
        legacy_name.push(".update");
        let legacy_candidate = exe_path.with_file_name(legacy_name);
        if legacy_candidate.exists() {
            let _ = fs::remove_file(legacy_candidate);
        }
    }
    let staged = update_temp_path(app_data_root);
    if staged.exists() {
        let _ = fs::remove_file(staged);
    }
}

fn update_temp_path(app_data_root: &Path) -> PathBuf {
    let dir = app_data_root.join("updates");
    let _ = fs::create_dir_all(&dir);
    dir.join("GrinchTV-App.new.exe")
}

fn load_pending_release_notes(path: &Path) -> Option<ReleaseNotes> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str::<ReleaseNotes>(&raw).ok()
}

fn build_release_notes(
    release: &GithubRelease,
    tag: &str,
    previous_tag: Option<String>,
) -> ReleaseNotes {
    let title = release
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let body = release
        .body
        .as_deref()
        .unwrap_or("")
        .trim()
        .to_string();
    let published_at = release
        .published_at
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    ReleaseNotes {
        tag: tag.to_string(),
        previous_tag,
        title,
        body,
        published_at,
    }
}

impl Updater {
    pub fn new(app_data_root: PathBuf) -> Arc<Self> {
        let manifest_path = app_data_root.join("installed_release.json");
        let pending_notes_path = app_data_root.join("pending_release_notes.json");
        cleanup_stale_update_file(&app_data_root);
        let current_tag = resolve_current_tag(&manifest_path);
        let pending_notes = load_pending_release_notes(&pending_notes_path);
        Arc::new(Self {
            app_data_root,
            manifest_path,
            pending_notes_path,
            status: Mutex::new(UpdateStatus {
                current_tag,
                latest_tag: None,
                state: "idle".to_string(),
                progress: 0,
                release_notes: pending_notes,
                latest_release_notes: None,
                error: None,
            }),
            running: AtomicBool::new(false),
        })
    }

    pub fn dismiss_release_notes(&self) {
        let _ = fs::remove_file(&self.pending_notes_path);
        self.update_status(|s| {
            s.release_notes = None;
        });
    }

    pub fn snapshot(&self) -> UpdateStatus {
        match self.status.lock() {
            Ok(guard) => guard.clone(),
            Err(poisoned) => poisoned.into_inner().clone(),
        }
    }

    fn update_status<F>(&self, f: F)
    where
        F: FnOnce(&mut UpdateStatus),
    {
        if let Ok(mut guard) = self.status.lock() {
            f(&mut guard);
        }
    }

    pub fn start_check(self: &Arc<Self>) {
        if self.running.swap(true, Ordering::SeqCst) {
            return;
        }
        let me = Arc::clone(self);
        thread::spawn(move || {
            me.run_check_and_update();
            me.running.store(false, Ordering::SeqCst);
        });
    }

    fn run_check_and_update(&self) {
        let current_tag = resolve_current_tag(&self.manifest_path);
        self.update_status(|s| {
            s.current_tag = current_tag.clone();
            s.state = "checking".to_string();
            s.progress = 0;
            s.error = None;
        });

        let api_agent = AgentBuilder::new()
            .timeout_connect(Duration::from_secs(6))
            .timeout(Duration::from_secs(12))
            .redirects(0)
            .build();

        let latest_url_str = format!(
            "https://api.github.com/repos/{}/{}/releases/latest",
            GITHUB_OWNER, GITHUB_REPO
        );
        let latest_url = match Url::parse(&latest_url_str) {
            Ok(u) => u,
            Err(_) => {
                self.update_status(|s| {
                    s.state = "error".to_string();
                    s.error = Some("URL de mise à jour invalide".to_string());
                });
                return;
            }
        };

        let resp = match fetch_trusted_github(&api_agent, &latest_url, "application/vnd.github+json")
        {
            Ok(r) => r,
            Err(msg) => {
                self.update_status(|s| {
                    s.state = "error".to_string();
                    s.error = Some(msg);
                });
                return;
            }
        };

        let mut json_bytes = Vec::new();
        if let Err(e) = resp
            .into_reader()
            .take((MAX_RELEASE_JSON_BYTES + 1) as u64)
            .read_to_end(&mut json_bytes)
        {
            self.update_status(|s| {
                s.state = "error".to_string();
                s.error = Some(format!("Lecture des infos de mise à jour impossible : {}", e));
            });
            return;
        }
        if json_bytes.len() > MAX_RELEASE_JSON_BYTES {
            self.update_status(|s| {
                s.state = "error".to_string();
                s.error = Some("Réponse serveur trop volumineuse".to_string());
            });
            return;
        }

        let release: GithubRelease = match serde_json::from_slice(&json_bytes) {
            Ok(r) => r,
            Err(_) => {
                self.update_status(|s| {
                    s.state = "error".to_string();
                    s.error = Some("Format de mise à jour invalide".to_string());
                });
                return;
            }
        };

        let latest_tag = release.tag_name.trim().to_string();
        let fetched_notes = build_release_notes(
            &release,
            &latest_tag,
            Some(current_tag.clone()),
        );

        if latest_tag.is_empty() || same_tag(&current_tag, &latest_tag) {
            let latest_notes = if latest_tag.is_empty() {
                None
            } else {
                Some(ReleaseNotes {
                    previous_tag: None,
                    ..fetched_notes
                })
            };
            self.update_status(|s| {
                s.latest_tag = Some(latest_tag);
                s.latest_release_notes = latest_notes;
                s.state = "up_to_date".to_string();
                s.progress = 100;
                s.error = None;
            });
            return;
        }

        #[cfg(not(windows))]
        {
            self.update_status(|s| {
                s.latest_tag = Some(latest_tag);
                s.state = "up_to_date".to_string();
                s.progress = 100;
            });
            return;
        }

        #[cfg(windows)]
        {
            let assets = release.assets.unwrap_or_default();
            let asset = match select_windows_exe_asset(&assets) {
                Some(a) => a,
                None => {
                    self.update_status(|s| {
                        s.latest_tag = Some(latest_tag);
                        s.state = "error".to_string();
                        s.error = Some(
                            "Aucun fichier exécutable trouvé dans la dernière mise à jour."
                                .to_string(),
                        );
                    });
                    return;
                }
            };

            let dl_url = match Url::parse(&asset.browser_download_url) {
                Ok(u) => u,
                Err(_) => {
                    self.update_status(|s| {
                        s.latest_tag = Some(latest_tag);
                        s.state = "error".to_string();
                        s.error = Some("Lien de téléchargement invalide".to_string());
                    });
                    return;
                }
            };

            let current_exe = match std::env::current_exe() {
                Ok(p) => p,
                Err(e) => {
                    self.update_status(|s| {
                        s.latest_tag = Some(latest_tag);
                        s.state = "error".to_string();
                        s.error = Some(format!("Chemin exécutable introuvable : {}", e));
                    });
                    return;
                }
            };

            self.update_status(|s| {
                s.latest_tag = Some(latest_tag.clone());
                s.state = "downloading".to_string();
                s.progress = 0;
                s.error = None;
            });

            let dl_agent = AgentBuilder::new()
                .timeout_connect(Duration::from_secs(10))
                .timeout(Duration::from_secs(180))
                .redirects(0)
                .build();

            let dl_resp =
                match fetch_trusted_github(&dl_agent, &dl_url, "application/octet-stream") {
                    Ok(r) => r,
                    Err(msg) => {
                        self.update_status(|s| {
                            s.state = "error".to_string();
                            s.error = Some(msg);
                        });
                        return;
                    }
                };

            let expected_len = dl_resp
                .header("content-length")
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(0);

            if expected_len > MAX_EXE_BYTES {
                self.update_status(|s| {
                    s.state = "error".to_string();
                    s.error = Some("Fichier de mise à jour trop volumineux".to_string());
                });
                return;
            }

            let temp_exe_path = update_temp_path(&self.app_data_root);
            let mut file = match File::create(&temp_exe_path) {
                Ok(f) => f,
                Err(e) => {
                    self.update_status(|s| {
                        s.state = "error".to_string();
                        s.error = Some(format!(
                            "Dossier en lecture seule, impossible d'écrire la mise à jour : {}",
                            e
                        ));
                    });
                    return;
                }
            };

            let mut reader = dl_resp.into_reader();
            let mut buf = vec![0u8; 64 * 1024];
            let mut downloaded: u64 = 0;
            let mut magic = [0u8; 2];
            let mut magic_len = 0usize;
            let mut last_pct: u8 = 0;

            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if magic_len < 2 {
                            let take = (2 - magic_len).min(n);
                            magic[magic_len..magic_len + take].copy_from_slice(&buf[..take]);
                            magic_len += take;
                        }
                        downloaded += n as u64;
                        if downloaded > MAX_EXE_BYTES {
                            let _ = fs::remove_file(&temp_exe_path);
                            self.update_status(|s| {
                                s.state = "error".to_string();
                                s.error = Some("Mise à jour interrompue (taille excessive)".to_string());
                            });
                            return;
                        }
                        if let Err(e) = file.write_all(&buf[..n]) {
                            let _ = fs::remove_file(&temp_exe_path);
                            self.update_status(|s| {
                                s.state = "error".to_string();
                                s.error = Some(format!("Écriture disque impossible : {}", e));
                            });
                            return;
                        }
                        if expected_len > 0 {
                            let pct = ((downloaded.saturating_mul(100)) / expected_len).min(99) as u8;
                            if pct != last_pct {
                                last_pct = pct;
                                self.update_status(|s| {
                                    s.progress = pct;
                                });
                            }
                        }
                    }
                    Err(e) => {
                        let _ = fs::remove_file(&temp_exe_path);
                        self.update_status(|s| {
                            s.state = "error".to_string();
                            s.error = Some(format!("Téléchargement interrompu : {}", e));
                        });
                        return;
                    }
                }
            }

            if let Err(e) = file.flush() {
                let _ = fs::remove_file(&temp_exe_path);
                self.update_status(|s| {
                    s.state = "error".to_string();
                    s.error = Some(format!("Écriture finale impossible : {}", e));
                });
                return;
            }
            drop(file);

            if downloaded < MIN_EXE_BYTES || magic != [b'M', b'Z'] {
                let _ = fs::remove_file(&temp_exe_path);
                self.update_status(|s| {
                    s.state = "error".to_string();
                    s.error = Some("Le fichier téléchargé n'est pas un exécutable Windows valide.".to_string());
                });
                return;
            }

            // Record installed tag and exact downloaded exe size before replacing
            let manifest = InstalledReleaseManifest {
                tag: latest_tag.clone(),
                exe_path: current_exe.to_string_lossy().into_owned(),
                exe_size: downloaded,
            };
            if let Ok(serialized) = serde_json::to_vec(&manifest) {
                let _ = fs::write(&self.manifest_path, serialized);
            }
            // Persist release notes so the "Nouveautés" modal displays right after restart
            if let Ok(notes_bytes) = serde_json::to_vec(&fetched_notes) {
                let _ = fs::write(&self.pending_notes_path, notes_bytes);
            }

            self.update_status(|s| {
                s.latest_release_notes = Some(fetched_notes.clone());
                s.state = "applying".to_string();
                s.progress = 100;
            });

            // Use copy /Y /B in-place so Windows Explorer keeps the exact same Desktop icon slot
            // and stage the download under LOCALAPPDATA so no extra file ever appears on Desktop.
            let script_path = self.app_data_root.join("apply_update.cmd");
            let script_body = "@echo off\r\n\
                setlocal\r\n\
                set \"RETRY=0\"\r\n\
                :waitloop\r\n\
                set /a RETRY+=1\r\n\
                if %RETRY% GTR 40 goto :done\r\n\
                ping -n 2 127.0.0.1 >nul\r\n\
                copy /Y /B \"%GRINCH_SRC%\" \"%GRINCH_DST%\" >nul 2>&1\r\n\
                if errorlevel 1 goto :waitloop\r\n\
                del /F /Q \"%GRINCH_SRC%\" >nul 2>&1\r\n\
                start \"\" \"%GRINCH_DST%\"\r\n\
                :done\r\n\
                (goto) 2>nul & del \"%~f0\"\r\n";

            if let Err(e) = fs::write(&script_path, script_body) {
                let _ = fs::remove_file(&temp_exe_path);
                self.update_status(|s| {
                    s.state = "error".to_string();
                    s.error = Some(format!("Impossible de préparer l'installation : {}", e));
                });
                return;
            }

            // Give the UI enough time so the user clearly sees the update banner before restart
            thread::sleep(Duration::from_millis(4000));

            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            let script_path_str = script_path.to_string_lossy();
            let spawn_res = std::process::Command::new("cmd")
                .args(["/C", script_path_str.as_ref()])
                .env("GRINCH_SRC", &temp_exe_path)
                .env("GRINCH_DST", &current_exe)
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();

            if let Err(e) = spawn_res {
                let _ = fs::remove_file(&script_path);
                self.update_status(|s| {
                    s.state = "error".to_string();
                    s.error = Some(format!("Impossible de relancer l'application : {}", e));
                });
                return;
            }

            std::process::exit(0);
        }
    }
}

use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

use crate::detect::BackendKind;

use std::time::{Duration, SystemTime};

const EMBEDDED_MAPPINGS: &str = include_str!("../mappings.json");
pub const REMOTE_MAPPINGS_URL: &str =
    "https://raw.githubusercontent.com/Ducthinh2014123/apt-everywhere/refs/heads/main/mappings.json";
const CACHE_TTL: Duration = Duration::from_secs(7 * 24 * 60 * 60);

pub type MappingTable = HashMap<String, HashMap<String, String>>;

/// Load Tier 1 embedded mappings and overlay optional Tier 2 caches
/// (`remote-mappings.json`, `repology-mappings.json`, `mappings.json`) so synced updates override stale embedded entries.
pub fn load_mappings() -> MappingTable {
    let mut table: MappingTable = serde_json::from_str(EMBEDDED_MAPPINGS).unwrap_or_default();

    for filename in [
        "remote-mappings.json",
        "repology-mappings.json",
        "mappings.json",
    ] {
        if let Some(path) = config_file_path(filename) {
            if let Ok(raw) = fs::read_to_string(path) {
                if let Ok(custom) = serde_json::from_str::<MappingTable>(&raw) {
                    for (pkg, per_backend) in custom {
                        let entry = table.entry(pkg).or_default();
                        for (backend, target_pkg) in per_backend {
                            entry.insert(backend, target_pkg);
                        }
                    }
                }
            }
        }
    }

    table
}

/// Fetch the latest `mappings.json` from GitHub into `~/.config/apt-everywhere/remote-mappings.json`.
pub fn refresh_remote_mappings() -> Result<usize, String> {
    let dest = config_file_path("remote-mappings.json")
        .ok_or_else(|| "Could not determine HOME/USERPROFILE directory".to_string())?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create config directory: {e}"))?;
    }

    let tmp = dest.with_extension("json.tmp");
    let status = fetch_url_to_file(REMOTE_MAPPINGS_URL, &tmp)?;
    if !status.success() {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Download exited with status {status}"));
    }

    let raw =
        fs::read_to_string(&tmp).map_err(|e| format!("Failed to read downloaded mappings: {e}"))?;
    let parsed: MappingTable = serde_json::from_str(&raw)
        .map_err(|e| format!("Downloaded mappings JSON is invalid: {e}"))?;
    let count = parsed.len();

    fs::rename(&tmp, &dest).map_err(|e| format!("Failed to save {}: {e}", dest.display()))?;
    Ok(count)
}

/// Auto-fetch remote mappings if the local cache is missing or older than 7 days.
pub fn ensure_remote_mappings_fresh() {
    let is_fresh = config_file_path("remote-mappings.json")
        .and_then(|p| fs::metadata(p).ok())
        .and_then(|m| m.modified().ok())
        .and_then(|mtime| SystemTime::now().duration_since(mtime).ok())
        .is_some_and(|age| age < CACHE_TTL);

    if !is_fresh {
        let _ = refresh_remote_mappings();
    }
}

#[cfg(not(windows))]
fn fetch_url_to_file(
    url: &str,
    dest: &std::path::Path,
) -> Result<std::process::ExitStatus, String> {
    Command::new("curl")
        .args(["-fsSL", "--max-time", "10", "-o"])
        .arg(dest)
        .arg(url)
        .status()
        .map_err(|e| format!("Failed to run curl: {e}"))
}

#[cfg(windows)]
fn fetch_url_to_file(
    url: &str,
    dest: &std::path::Path,
) -> Result<std::process::ExitStatus, String> {
    let ps = format!(
        "Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 -Uri '{}' -OutFile '{}'",
        url,
        dest.display()
    );
    Command::new("powershell")
        .args(["-NoProfile", "-Command", &ps])
        .status()
        .map_err(|e| format!("Failed to run powershell: {e}"))
}

fn config_file_path(filename: &str) -> Option<PathBuf> {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .map(|home| {
            PathBuf::from(home)
                .join(".config/apt-everywhere")
                .join(filename)
        })
}

/// Apply Tier 3 heuristic suffix/prefix rules when no exact mapping exists.
pub fn apply_heuristic(pkg: &str, backend: BackendKind) -> String {
    let key = backend.mapping_key();
    if matches!(key, "apt" | "pkg") {
        return pkg.to_string();
    }

    // python3-<name> -> python-<name> (Arch), py3-<name> (Alpine)
    if let Some(rest) = pkg.strip_prefix("python3-") {
        return match key {
            "pacman" => format!("python-{rest}"),
            "apk" => format!("py3-{rest}"),
            _ => pkg.to_string(),
        };
    }

    // <name>-dev / lib<name>-dev -> <name>-devel (dnf/zypper/xbps), <name> (Arch)
    if let Some(stem) = pkg.strip_suffix("-dev") {
        let base = stem.strip_prefix("lib").unwrap_or(stem);
        return match key {
            "pacman" => base.to_string(),
            "dnf" | "zypper" | "xbps" => {
                if stem.starts_with("lib") {
                    format!("{stem}-devel")
                } else {
                    format!("{base}-devel")
                }
            }
            _ => pkg.to_string(),
        };
    }

    pkg.to_string()
}

/// Build ordered lookup keys for `mappings.json` from host `os_id` and `version_id`.
fn distro_lookup_keys(os_id: &str, version_id: &str, base_key: &str) -> Vec<String> {
    let mut keys = Vec::new();
    if base_key == "dnf" {
        let id = os_id.trim().to_ascii_lowercase();
        let ver = version_id.trim();
        let major = ver.split('.').next().unwrap_or("");
        if id == "amzn" {
            if ver.starts_with("2023") {
                keys.push("dnf@amzn2023".to_string());
                keys.push("dnf@el9".to_string());
            } else if ver.starts_with('2') {
                keys.push("dnf@amzn2".to_string());
                keys.push("dnf@el7".to_string());
            }
        } else if matches!(
            id.as_str(),
            "rhel" | "rocky" | "almalinux" | "centos" | "ol" | "eurolinux"
        ) && !major.is_empty()
        {
            keys.push(format!("dnf@{id}{major}"));
            keys.push(format!("dnf@el{major}"));
        } else if id == "fedora" {
            keys.push("dnf@fedora".to_string());
        }
    }
    keys.push(base_key.to_string());
    keys
}

/// Translate Debian/Ubuntu package names into native package names for `backend`
/// and host distro (`os_id`, `version_id`).
/// Tier 1/2 exact/Repology mappings take precedence over Tier 3 heuristics.
pub fn map_packages_for_os(
    packages: &[String],
    backend: BackendKind,
    os_id: &str,
    version_id: &str,
    table: &MappingTable,
) -> Vec<String> {
    let base_key = backend.mapping_key();
    let keys = distro_lookup_keys(os_id, version_id, base_key);
    let mut out = Vec::new();

    for pkg in packages {
        let mapped = table
            .get(pkg)
            .and_then(|m| keys.iter().find_map(|k| m.get(k)));
        if let Some(target) = mapped {
            out.extend(target.split_whitespace().map(str::to_string));
        } else {
            out.push(apply_heuristic(pkg, backend));
        }
    }

    out
}

/// Translate Debian/Ubuntu package names into native package names for `backend`.
/// Tier 1/2 exact/Repology mappings take precedence over Tier 3 heuristics.
#[allow(dead_code)]
pub fn map_packages(
    packages: &[String],
    backend: BackendKind,
    table: &MappingTable,
) -> Vec<String> {
    map_packages_for_os(packages, backend, "", "", table)
}

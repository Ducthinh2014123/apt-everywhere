use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::PathBuf;

use crate::detect::BackendKind;

const EMBEDDED_MAPPINGS: &str = include_str!("../mappings.json");

pub type MappingTable = HashMap<String, HashMap<String, String>>;

/// Load Tier 1 embedded mappings and merge optional Tier 2 user/Repology JSON overrides
/// from `~/.config/apt-everywhere/repology-mappings.json` and `mappings.json`.
pub fn load_mappings() -> MappingTable {
    let mut table: MappingTable =
        serde_json::from_str(EMBEDDED_MAPPINGS).unwrap_or_default();

    for filename in ["repology-mappings.json", "mappings.json"] {
        if let Some(path) = config_file_path(filename) {
            if let Ok(raw) = fs::read_to_string(path) {
                if let Ok(custom) = serde_json::from_str::<MappingTable>(&raw) {
                    for (pkg, per_backend) in custom {
                        let entry = table.entry(pkg).or_default();
                        for (backend, target_pkg) in per_backend {
                            entry.entry(backend).or_insert(target_pkg);
                        }
                    }
                }
            }
        }
    }

    table
}

fn config_file_path(filename: &str) -> Option<PathBuf> {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .map(|home| PathBuf::from(home).join(".config/apt-everywhere").join(filename))
}

/// Apply Tier 3 heuristic suffix/prefix rules when no exact mapping exists.
pub fn apply_heuristic(pkg: &str, backend: BackendKind) -> String {
    if matches!(backend, BackendKind::Apt | BackendKind::TermuxPkg) {
        return pkg.to_string();
    }

    // python3-<name> -> python-<name> (Arch), py3-<name> (Alpine)
    if let Some(rest) = pkg.strip_prefix("python3-") {
        return match backend {
            BackendKind::Pacman | BackendKind::Yay => format!("python-{rest}"),
            BackendKind::Apk => format!("py3-{rest}"),
            _ => pkg.to_string(),
        };
    }

    // <name>-dev / lib<name>-dev -> <name>-devel (dnf/zypper/xbps), <name> (Arch)
    if let Some(stem) = pkg.strip_suffix("-dev") {
        let base = stem.strip_prefix("lib").unwrap_or(stem);
        return match backend {
            BackendKind::Pacman | BackendKind::Yay => base.to_string(),
            BackendKind::Dnf | BackendKind::Zypper | BackendKind::Xbps => {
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

/// Translate Debian/Ubuntu package names into native package names for `backend`.
/// Tier 1/2 exact/Repology mappings take precedence over Tier 3 heuristics.
pub fn map_packages(packages: &[String], backend: BackendKind, table: &MappingTable) -> Vec<String> {
    let key = backend.as_str();
    let mut out = Vec::new();

    for pkg in packages {
        if let Some(mapped) = table.get(pkg).and_then(|m| m.get(key)) {
            out.extend(mapped.split_whitespace().map(str::to_string));
        } else {
            out.push(apply_heuristic(pkg, backend));
        }
    }

    out
}

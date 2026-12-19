use std::env;
use std::fs;
use std::path::Path;

/// Supported native package manager backends.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackendKind {
    Apt,
    Pacman,
    Yay,
    Dnf,
    Zypper,
    Apk,
    Xbps,
    Nix,
    Brew,
    Winget,
    Choco,
    Scoop,
    TermuxPkg,
}

impl BackendKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Apt => "apt",
            Self::Pacman => "pacman",
            Self::Yay => "yay",
            Self::Dnf => "dnf",
            Self::Zypper => "zypper",
            Self::Apk => "apk",
            Self::Xbps => "xbps",
            Self::Nix => "nix",
            Self::Brew => "brew",
            Self::Winget => "winget",
            Self::Choco => "choco",
            Self::Scoop => "scoop",
            Self::TermuxPkg => "pkg",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        match name.trim().to_ascii_lowercase().as_str() {
            "apt" | "apt-get" => Some(Self::Apt),
            "pacman" => Some(Self::Pacman),
            "yay" => Some(Self::Yay),
            "dnf" | "yum" => Some(Self::Dnf),
            "zypper" => Some(Self::Zypper),
            "apk" => Some(Self::Apk),
            "xbps" | "xbps-install" => Some(Self::Xbps),
            "nix" | "nix-env" => Some(Self::Nix),
            "brew" | "homebrew" => Some(Self::Brew),
            "winget" => Some(Self::Winget),
            "choco" | "chocolatey" => Some(Self::Choco),
            "scoop" => Some(Self::Scoop),
            "pkg" | "termux" => Some(Self::TermuxPkg),
            _ => None,
        }
    }
}

/// Detected host operating system metadata and selected package manager.
#[derive(Debug, Clone)]
pub struct OsInfo {
    #[allow(dead_code)]
    pub os_id: String,
    pub pretty_name: String,
    pub is_tumbleweed: bool,
    pub backend: BackendKind,
}

/// Parse key=value fields from `/etc/os-release` content.
pub fn parse_os_release(content: &str) -> (String, String, bool) {
    let mut id = String::from("linux");
    let mut pretty = String::from("Linux");
    let mut is_tumbleweed = false;

    for line in content.lines() {
        let line = line.trim();
        if let Some(val) = line.strip_prefix("ID=") {
            id = val.trim_matches('"').to_ascii_lowercase();
        } else if let Some(val) = line.strip_prefix("PRETTY_NAME=") {
            pretty = val.trim_matches('"').to_string();
        }
    }

    if id.contains("tumbleweed") || pretty.to_ascii_lowercase().contains("tumbleweed") {
        is_tumbleweed = true;
    }

    (id, pretty, is_tumbleweed)
}

/// Check if an executable exists in `PATH`.
pub fn binary_exists(bin: &str) -> bool {
    let path_var = env::var_os("PATH").unwrap_or_default();
    env::split_paths(&path_var).any(|dir| {
        let candidate = dir.join(bin);
        #[cfg(windows)]
        {
            if candidate.is_file() {
                return true;
            }
            ["exe", "cmd", "bat"]
                .iter()
                .any(|ext| dir.join(format!("{bin}.{ext}")).is_file())
        }
        #[cfg(not(windows))]
        {
            candidate.is_file()
        }
    })
}

/// Detect the current OS and pick the best matching package manager backend.
pub fn detect_os(override_backend: Option<&str>) -> Result<OsInfo, String> {
    let (os_id, pretty_name, is_tumbleweed) = if cfg!(target_os = "macos") {
        ("macos".to_string(), "macOS".to_string(), false)
    } else if cfg!(target_os = "windows") {
        ("windows".to_string(), "Windows".to_string(), false)
    } else if env::var_os("TERMUX_VERSION").is_some() || Path::new("/data/data/com.termux").exists()
    {
        ("termux".to_string(), "Android (Termux)".to_string(), false)
    } else if let Ok(content) = fs::read_to_string("/etc/os-release") {
        parse_os_release(&content)
    } else {
        ("unknown".to_string(), env::consts::OS.to_string(), false)
    };

    if let Some(name) = override_backend {
        let backend = BackendKind::from_name(name)
            .ok_or_else(|| format!("Unsupported backend override: '{name}'"))?;
        return Ok(OsInfo {
            os_id,
            pretty_name,
            is_tumbleweed,
            backend,
        });
    }

    let candidates: &[(&str, BackendKind)] = if os_id == "macos" {
        &[("brew", BackendKind::Brew)]
    } else if os_id == "windows" {
        &[
            ("winget", BackendKind::Winget),
            ("choco", BackendKind::Choco),
            ("scoop", BackendKind::Scoop),
        ]
    } else if os_id == "termux" {
        &[("pkg", BackendKind::TermuxPkg), ("apt", BackendKind::Apt)]
    } else {
        &[
            ("zypper", BackendKind::Zypper),
            ("pacman", BackendKind::Pacman),
            ("yay", BackendKind::Yay),
            ("dnf", BackendKind::Dnf),
            ("apk", BackendKind::Apk),
            ("xbps-install", BackendKind::Xbps),
            ("nix-env", BackendKind::Nix),
            ("apt", BackendKind::Apt),
            ("brew", BackendKind::Brew),
        ]
    };

    for (bin, kind) in candidates {
        if binary_exists(bin) {
            return Ok(OsInfo {
                os_id,
                pretty_name,
                is_tumbleweed,
                backend: *kind,
            });
        }
    }

    Err(format!(
        "No supported package manager found on {pretty_name}. Try passing --backend <name>."
    ))
}

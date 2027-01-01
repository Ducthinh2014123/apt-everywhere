use std::env;
use std::fs;
use std::path::Path;

/// Supported native package manager backends.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackendKind {
    Apt,
    Nala,
    Aptitude,
    Dpkg,
    Pacman,
    Yay,
    Paru,
    Pikaur,
    Trizen,
    Pamac,
    Dnf,
    Dnf5,
    Yum,
    Microdnf,
    Rpm,
    RpmOstree,
    Zypper,
    TransactionalUpdate,
    Apk,
    Xbps,
    Nix,
    NixProfile,
    Emerge,
    Eopkg,
    Slackpkg,
    Sbopkg,
    SlaptGet,
    Swupd,
    Guix,
    PrtGet,
    Kiss,
    Urpmi,
    Pkcon,
    Apx,
    Flatpak,
    Snap,
    Brew,
    Pkgx,
    Mise,
    Winget,
    Choco,
    Scoop,
    TermuxPkg,
}

impl BackendKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Apt => "apt",
            Self::Nala => "nala",
            Self::Aptitude => "aptitude",
            Self::Dpkg => "dpkg",
            Self::Pacman => "pacman",
            Self::Yay => "yay",
            Self::Paru => "paru",
            Self::Pikaur => "pikaur",
            Self::Trizen => "trizen",
            Self::Pamac => "pamac",
            Self::Dnf => "dnf",
            Self::Dnf5 => "dnf5",
            Self::Yum => "yum",
            Self::Microdnf => "microdnf",
            Self::Rpm => "rpm",
            Self::RpmOstree => "rpm-ostree",
            Self::Zypper => "zypper",
            Self::TransactionalUpdate => "transactional-update",
            Self::Apk => "apk",
            Self::Xbps => "xbps",
            Self::Nix => "nix-env",
            Self::NixProfile => "nix",
            Self::Emerge => "emerge",
            Self::Eopkg => "eopkg",
            Self::Slackpkg => "slackpkg",
            Self::Sbopkg => "sbopkg",
            Self::SlaptGet => "slapt-get",
            Self::Swupd => "swupd",
            Self::Guix => "guix",
            Self::PrtGet => "prt-get",
            Self::Kiss => "kiss",
            Self::Urpmi => "urpmi",
            Self::Pkcon => "pkcon",
            Self::Apx => "apx",
            Self::Flatpak => "flatpak",
            Self::Snap => "snap",
            Self::Brew => "brew",
            Self::Pkgx => "pkgx",
            Self::Mise => "mise",
            Self::Winget => "winget",
            Self::Choco => "choco",
            Self::Scoop => "scoop",
            Self::TermuxPkg => "pkg",
        }
    }

    /// Canonical key used for `mappings.json` lookup.
    pub fn mapping_key(self) -> &'static str {
        match self {
            Self::Apt | Self::Nala | Self::Aptitude | Self::Dpkg => "apt",
            Self::Pacman | Self::Yay | Self::Paru | Self::Pikaur | Self::Trizen | Self::Pamac => {
                "pacman"
            }
            Self::Dnf | Self::Dnf5 | Self::Yum | Self::Microdnf | Self::Rpm | Self::RpmOstree => {
                "dnf"
            }
            Self::Zypper | Self::TransactionalUpdate => "zypper",
            Self::Nix | Self::NixProfile => "nix",
            _ => self.as_str(),
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        match name.trim().to_ascii_lowercase().as_str() {
            "apt" | "apt-get" => Some(Self::Apt),
            "nala" => Some(Self::Nala),
            "aptitude" => Some(Self::Aptitude),
            "dpkg" => Some(Self::Dpkg),
            "pacman" => Some(Self::Pacman),
            "yay" => Some(Self::Yay),
            "paru" => Some(Self::Paru),
            "pikaur" => Some(Self::Pikaur),
            "trizen" => Some(Self::Trizen),
            "pamac" => Some(Self::Pamac),
            "dnf" => Some(Self::Dnf),
            "dnf5" => Some(Self::Dnf5),
            "yum" => Some(Self::Yum),
            "microdnf" => Some(Self::Microdnf),
            "rpm" => Some(Self::Rpm),
            "rpm-ostree" => Some(Self::RpmOstree),
            "zypper" => Some(Self::Zypper),
            "transactional-update" => Some(Self::TransactionalUpdate),
            "apk" => Some(Self::Apk),
            "xbps" | "xbps-install" | "xbps-remove" | "xbps-query" => Some(Self::Xbps),
            "nix-env" => Some(Self::Nix),
            "nix" => Some(Self::NixProfile),
            "emerge" | "portage" => Some(Self::Emerge),
            "eopkg" => Some(Self::Eopkg),
            "slackpkg" => Some(Self::Slackpkg),
            "sbopkg" => Some(Self::Sbopkg),
            "slapt-get" => Some(Self::SlaptGet),
            "swupd" => Some(Self::Swupd),
            "guix" => Some(Self::Guix),
            "prt-get" => Some(Self::PrtGet),
            "kiss" => Some(Self::Kiss),
            "urpmi" => Some(Self::Urpmi),
            "pkcon" | "packagekit" => Some(Self::Pkcon),
            "apx" => Some(Self::Apx),
            "flatpak" => Some(Self::Flatpak),
            "snap" => Some(Self::Snap),
            "brew" | "homebrew" => Some(Self::Brew),
            "pkgx" => Some(Self::Pkgx),
            "mise" => Some(Self::Mise),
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
    pub version_id: String,
    pub pretty_name: String,
    pub is_tumbleweed: bool,
    pub backend: BackendKind,
}

/// Parse key=value fields from `/etc/os-release` content:
/// `(id, version_id, pretty_name, is_tumbleweed)`.
pub fn parse_os_release_full(content: &str) -> (String, String, String, bool) {
    let mut id = String::from("linux");
    let mut version_id = String::new();
    let mut pretty = String::from("Linux");
    let mut is_tumbleweed = false;

    for line in content.lines() {
        let line = line.trim();
        if let Some(val) = line.strip_prefix("ID=") {
            id = val.trim_matches('"').to_ascii_lowercase();
        } else if let Some(val) = line.strip_prefix("VERSION_ID=") {
            version_id = val.trim_matches('"').to_ascii_lowercase();
        } else if let Some(val) = line.strip_prefix("PRETTY_NAME=") {
            pretty = val.trim_matches('"').to_string();
        }
    }

    if id.contains("tumbleweed") || pretty.to_ascii_lowercase().contains("tumbleweed") {
        is_tumbleweed = true;
    }

    (id, version_id, pretty, is_tumbleweed)
}

/// Parse `(id, pretty_name, is_tumbleweed)` from `/etc/os-release` content.
#[allow(dead_code)]
pub fn parse_os_release(content: &str) -> (String, String, bool) {
    let (id, _version_id, pretty, is_tumbleweed) = parse_os_release_full(content);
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
    let (os_id, version_id, pretty_name, is_tumbleweed) = if cfg!(target_os = "macos") {
        ("macos".to_string(), String::new(), "macOS".to_string(), false)
    } else if cfg!(target_os = "windows") {
        ("windows".to_string(), String::new(), "Windows".to_string(), false)
    } else if env::var_os("TERMUX_VERSION").is_some() || Path::new("/data/data/com.termux").exists()
    {
        ("termux".to_string(), String::new(), "Android (Termux)".to_string(), false)
    } else if let Ok(content) = fs::read_to_string("/etc/os-release") {
        parse_os_release_full(&content)
    } else {
        ("unknown".to_string(), String::new(), env::consts::OS.to_string(), false)
    };

    if let Some(name) = override_backend {
        let backend = BackendKind::from_name(name)
            .ok_or_else(|| format!("Unsupported backend override: '{name}'"))?;
        return Ok(OsInfo {
            os_id,
            version_id,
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
            ("transactional-update", BackendKind::TransactionalUpdate),
            ("zypper", BackendKind::Zypper),
            ("rpm-ostree", BackendKind::RpmOstree),
            ("dnf5", BackendKind::Dnf5),
            ("dnf", BackendKind::Dnf),
            ("microdnf", BackendKind::Microdnf),
            ("yum", BackendKind::Yum),
            ("pacman", BackendKind::Pacman),
            ("yay", BackendKind::Yay),
            ("paru", BackendKind::Paru),
            ("pikaur", BackendKind::Pikaur),
            ("trizen", BackendKind::Trizen),
            ("pamac", BackendKind::Pamac),
            ("apk", BackendKind::Apk),
            ("xbps-install", BackendKind::Xbps),
            ("emerge", BackendKind::Emerge),
            ("eopkg", BackendKind::Eopkg),
            ("swupd", BackendKind::Swupd),
            ("guix", BackendKind::Guix),
            ("urpmi", BackendKind::Urpmi),
            ("slackpkg", BackendKind::Slackpkg),
            ("slapt-get", BackendKind::SlaptGet),
            ("sbopkg", BackendKind::Sbopkg),
            ("prt-get", BackendKind::PrtGet),
            ("kiss", BackendKind::Kiss),
            ("apx", BackendKind::Apx),
            ("nix-env", BackendKind::Nix),
            ("nix", BackendKind::NixProfile),
            ("apt", BackendKind::Apt),
            ("nala", BackendKind::Nala),
            ("aptitude", BackendKind::Aptitude),
            ("dpkg", BackendKind::Dpkg),
            ("rpm", BackendKind::Rpm),
            ("pkcon", BackendKind::Pkcon),
            ("flatpak", BackendKind::Flatpak),
            ("snap", BackendKind::Snap),
            ("brew", BackendKind::Brew),
            ("pkgx", BackendKind::Pkgx),
            ("mise", BackendKind::Mise),
        ]
    };

    for (bin, kind) in candidates {
        if binary_exists(bin) {
            return Ok(OsInfo {
                os_id,
                version_id,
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

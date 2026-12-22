use std::process::{Command, ExitStatus};

use crate::detect::{BackendKind, OsInfo};

/// Abstract apt action supported across package managers.
#[derive(Debug, Clone)]
pub enum AptAction {
    Update,
    Upgrade,
    FullUpgrade,
    Install(Vec<String>),
    Remove(Vec<String>),
    Purge(Vec<String>),
    Search(Vec<String>),
    Show(String),
    List { installed: bool },
    Clean,
    Autoremove,
}

/// Concrete native command ready to display or execute.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandSpec {
    pub program: String,
    pub args: Vec<String>,
    pub needs_sudo: bool,
}

impl CommandSpec {
    pub fn render(&self) -> String {
        let mut parts = Vec::new();
        if self.needs_sudo {
            parts.push("sudo".to_string());
        }
        parts.push(self.program.clone());
        parts.extend(self.args.iter().cloned());
        parts.join(" ")
    }

    pub fn execute(&self) -> Result<ExitStatus, String> {
        let mut cmd = if self.needs_sudo {
            let mut c = Command::new("sudo");
            c.arg(&self.program);
            c
        } else {
            Command::new(&self.program)
        };
        cmd.args(&self.args)
            .status()
            .map_err(|e| format!("Failed to launch '{}': {e}", self.render()))
    }
}

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|x| (*x).to_string()).collect()
}

/// Translate an `AptAction` into the native `CommandSpec` for the detected OS/backend.
pub fn translate(os: &OsInfo, action: &AptAction, yes: bool) -> Result<CommandSpec, String> {
    let mut args: Vec<String> = Vec::new();
    let mut needs_sudo = false;

    let program = match os.backend {
        BackendKind::Apt | BackendKind::Nala | BackendKind::Aptitude => {
            match action {
                AptAction::Update => {
                    args.push("update".into());
                    needs_sudo = true;
                }
                AptAction::Upgrade => {
                    args.push(
                        if matches!(os.backend, BackendKind::Aptitude) {
                            "safe-upgrade"
                        } else {
                            "upgrade"
                        }
                        .into(),
                    );
                    if yes {
                        args.push("-y".into());
                    }
                    needs_sudo = true;
                }
                AptAction::FullUpgrade => {
                    args.push("full-upgrade".into());
                    if yes {
                        args.push("-y".into());
                    }
                    needs_sudo = true;
                }
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    if yes {
                        args.push("-y".into());
                    }
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Remove(pkgs) => {
                    args.push("remove".into());
                    if yes {
                        args.push("-y".into());
                    }
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Purge(pkgs) => {
                    args.push("purge".into());
                    if yes {
                        args.push("-y".into());
                    }
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => {
                    args.extend(s(&["show", pkg]));
                }
                AptAction::List { installed } => {
                    if matches!(os.backend, BackendKind::Aptitude) {
                        args.push("search".into());
                        if *installed {
                            args.push("~i".into());
                        }
                    } else {
                        args.push("list".into());
                        if *installed {
                            args.push("--installed".into());
                        }
                    }
                }
                AptAction::Clean => {
                    args.push("clean".into());
                    needs_sudo = true;
                }
                AptAction::Autoremove => {
                    args.push("autoremove".into());
                    if yes {
                        args.push("-y".into());
                    }
                    needs_sudo = true;
                }
            }
            match os.backend {
                // Use /usr/bin/apt directly to avoid infinite recursion when aliased as 'apt'
                BackendKind::Apt => "/usr/bin/apt",
                BackendKind::Nala => "nala",
                BackendKind::Aptitude => "aptitude",
                _ => unreachable!(),
            }
        }
        BackendKind::Dpkg => {
            match action {
                AptAction::Install(pkgs) => {
                    args.push("-i".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Remove(pkgs) => {
                    args.push("-r".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Purge(pkgs) => {
                    args.push("-P".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Show(pkg) => args.extend(s(&["-s", pkg])),
                AptAction::List { .. } | AptAction::Search(_) => args.push("-l".into()),
                _ => return Err("dpkg only handles .deb install/remove/purge/show/list; use 'apt' for repo actions".into()),
            }
            "dpkg"
        }
        BackendKind::Zypper => {
            if yes {
                args.push("-n".into());
            }
            match action {
                AptAction::Update => {
                    args.push("refresh".into());
                    needs_sudo = true;
                }
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push(if os.is_tumbleweed { "dup" } else { "up" }.into());
                    needs_sudo = true;
                }
                AptAction::Install(pkgs) => {
                    args.push("in".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Remove(pkgs) => {
                    args.push("rm".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Purge(pkgs) => {
                    args.extend(s(&["rm", "--clean-deps"]));
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Search(terms) => {
                    args.clear();
                    args.push("se".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => {
                    args.clear();
                    args.extend(s(&["info", pkg]));
                }
                AptAction::List { installed } => {
                    args.clear();
                    args.push("se".into());
                    if *installed {
                        args.push("-i".into());
                    }
                }
                AptAction::Clean => {
                    args.clear();
                    args.push("clean".into());
                    needs_sudo = true;
                }
                AptAction::Autoremove => {
                    return Err(
                        "zypper has no direct 'autoremove'; try 'zypper packages --unneeded'"
                            .into(),
                    );
                }
            }
            "zypper"
        }
        BackendKind::Pacman
        | BackendKind::Yay
        | BackendKind::Paru
        | BackendKind::Pikaur
        | BackendKind::Trizen => {
            let bin = os.backend.as_str();
            let root = matches!(os.backend, BackendKind::Pacman);
            match action {
                AptAction::Update => {
                    args.push("-Sy".into());
                    needs_sudo = root;
                }
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push("-Syu".into());
                    needs_sudo = root;
                }
                AptAction::Install(pkgs) => {
                    args.push("-S".into());
                    args.extend(pkgs.clone());
                    needs_sudo = root;
                }
                AptAction::Remove(pkgs) => {
                    args.push("-R".into());
                    args.extend(pkgs.clone());
                    needs_sudo = root;
                }
                AptAction::Purge(pkgs) => {
                    args.push("-Rns".into());
                    args.extend(pkgs.clone());
                    needs_sudo = root;
                }
                AptAction::Search(terms) => {
                    args.push("-Ss".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => {
                    args.extend(s(&["-Si", pkg]));
                }
                AptAction::List { installed } => {
                    args.push(if *installed { "-Q" } else { "-Sl" }.into());
                }
                AptAction::Clean => {
                    args.push("-Sc".into());
                    needs_sudo = root;
                }
                AptAction::Autoremove => {
                    return Err(
                        "On Arch, remove orphans with: pacman -Qtdq | sudo pacman -Rns -".into(),
                    );
                }
            }
            if yes
                && !matches!(
                    action,
                    AptAction::Search(_) | AptAction::Show(_) | AptAction::List { .. }
                )
            {
                args.push("--noconfirm".into());
            }
            bin
        }
        BackendKind::Pamac => {
            match action {
                AptAction::Update => args.push("checkupdates".into()),
                AptAction::Upgrade | AptAction::FullUpgrade => args.push("upgrade".into()),
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("remove".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["info", pkg])),
                AptAction::List { installed } => {
                    args.push("list".into());
                    if *installed {
                        args.push("-i".into());
                    }
                }
                AptAction::Clean => args.push("clean".into()),
                AptAction::Autoremove => args.extend(s(&["remove", "-o"])),
            }
            if yes
                && !matches!(
                    action,
                    AptAction::Update
                        | AptAction::Search(_)
                        | AptAction::Show(_)
                        | AptAction::List { .. }
                )
            {
                args.push("--no-confirm".into());
            }
            "pamac"
        }
        BackendKind::Dnf | BackendKind::Dnf5 | BackendKind::Yum | BackendKind::Microdnf => {
            match action {
                AptAction::Update => {
                    args.push(
                        if matches!(os.backend, BackendKind::Microdnf) {
                            "makecache"
                        } else {
                            "check-update"
                        }
                        .into(),
                    );
                }
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push("upgrade".into());
                    needs_sudo = true;
                }
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("remove".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => {
                    args.extend(s(&["info", pkg]));
                }
                AptAction::List { installed } => {
                    if matches!(os.backend, BackendKind::Microdnf) {
                        args.push("repoquery".into());
                        if *installed {
                            args.push("--installed".into());
                        }
                    } else {
                        args.push("list".into());
                        args.push(
                            if *installed {
                                "--installed"
                            } else {
                                "--available"
                            }
                            .into(),
                        );
                    }
                }
                AptAction::Clean => {
                    args.extend(s(&["clean", "all"]));
                    needs_sudo = true;
                }
                AptAction::Autoremove => {
                    args.push("autoremove".into());
                    needs_sudo = true;
                }
            }
            if yes && needs_sudo {
                args.push("-y".into());
            }
            os.backend.as_str()
        }
        BackendKind::Rpm => {
            match action {
                AptAction::Install(pkgs) => {
                    args.push("-ivh".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push("-Uvh".into());
                    needs_sudo = true;
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("-e".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Show(pkg) => args.extend(s(&["-qi", pkg])),
                AptAction::List { .. } | AptAction::Search(_) => args.push("-qa".into()),
                _ => return Err("rpm only handles local .rpm install/upgrade/remove/query; use 'dnf' for repo actions".into()),
            }
            "rpm"
        }
        BackendKind::RpmOstree => {
            match action {
                AptAction::Update => args.extend(s(&["upgrade", "--check"])),
                AptAction::Upgrade | AptAction::FullUpgrade => args.push("upgrade".into()),
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("uninstall".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["status", pkg])),
                AptAction::List { .. } => args.push("status".into()),
                AptAction::Clean => args.extend(s(&["cleanup", "-m"])),
                AptAction::Autoremove => args.extend(s(&["cleanup", "-p"])),
            }
            "rpm-ostree"
        }
        BackendKind::TransactionalUpdate => match action {
            AptAction::Update => {
                args.push("refresh".into());
                needs_sudo = true;
                "zypper"
            }
            AptAction::Upgrade | AptAction::FullUpgrade => {
                args.push("dup".into());
                needs_sudo = true;
                "transactional-update"
            }
            AptAction::Install(pkgs) => {
                args.extend(s(&["pkg", "install"]));
                args.extend(pkgs.clone());
                needs_sudo = true;
                "transactional-update"
            }
            AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                args.extend(s(&["pkg", "remove"]));
                args.extend(pkgs.clone());
                needs_sudo = true;
                "transactional-update"
            }
            AptAction::Search(terms) => {
                args.push("se".into());
                args.extend(terms.clone());
                "zypper"
            }
            AptAction::Show(pkg) => {
                args.extend(s(&["info", pkg]));
                "zypper"
            }
            AptAction::List { installed } => {
                args.push("se".into());
                if *installed {
                    args.push("-i".into());
                }
                "zypper"
            }
            AptAction::Clean | AptAction::Autoremove => {
                args.extend(s(&["cleanup"]));
                needs_sudo = true;
                "transactional-update"
            }
        },
        BackendKind::Apk => {
            match action {
                AptAction::Update => {
                    args.push("update".into());
                    needs_sudo = true;
                }
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push("upgrade".into());
                    needs_sudo = true;
                }
                AptAction::Install(pkgs) => {
                    args.push("add".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("del".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => {
                    args.extend(s(&["info", pkg]));
                }
                AptAction::List { installed } => {
                    if *installed {
                        args.push("info".into());
                    } else {
                        args.push("search".into());
                    }
                }
                AptAction::Clean => {
                    args.extend(s(&["cache", "clean"]));
                    needs_sudo = true;
                }
                AptAction::Autoremove => {
                    return Err("apk cleans dependencies automatically on 'apk del'".into());
                }
            }
            "apk"
        }
        BackendKind::Xbps => match action {
            AptAction::Update => {
                args.push("-S".into());
                needs_sudo = true;
                "xbps-install"
            }
            AptAction::Upgrade | AptAction::FullUpgrade => {
                args.push("-Su".into());
                if yes {
                    args.push("-y".into());
                }
                needs_sudo = true;
                "xbps-install"
            }
            AptAction::Install(pkgs) => {
                args.push("-S".into());
                if yes {
                    args.push("-y".into());
                }
                args.extend(pkgs.clone());
                needs_sudo = true;
                "xbps-install"
            }
            AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                args.push("-R".into());
                if yes {
                    args.push("-y".into());
                }
                args.extend(pkgs.clone());
                needs_sudo = true;
                "xbps-remove"
            }
            AptAction::Search(terms) => {
                args.push("-Rs".into());
                args.extend(terms.clone());
                "xbps-query"
            }
            AptAction::Show(pkg) => {
                args.extend(s(&["-R", pkg]));
                "xbps-query"
            }
            AptAction::List { installed } => {
                if *installed {
                    args.push("-l".into());
                } else {
                    args.push("-Rs".into());
                }
                "xbps-query"
            }
            AptAction::Clean => {
                args.push("-O".into());
                if yes {
                    args.push("-y".into());
                }
                needs_sudo = true;
                "xbps-remove"
            }
            AptAction::Autoremove => {
                args.push("-o".into());
                if yes {
                    args.push("-y".into());
                }
                needs_sudo = true;
                "xbps-remove"
            }
        },
        BackendKind::Nix => {
            match action {
                AptAction::Update => args.push("--update".into()),
                AptAction::Upgrade | AptAction::FullUpgrade => args.push("-u".into()),
                AptAction::Install(pkgs) => {
                    args.push("-iA".into());
                    for p in pkgs {
                        args.push(format!("nixpkgs.{p}"));
                    }
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("-e".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.push("-qaP".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => {
                    args.extend(s(&["-qa", "--description", pkg]));
                }
                AptAction::List { installed } => {
                    if *installed {
                        args.push("-q".into());
                    } else {
                        args.push("-qaP".into());
                    }
                }
                AptAction::Clean => {
                    return Err("Use 'nix-collect-garbage' to clean unused Nix store paths".into());
                }
                AptAction::Autoremove => {
                    return Err(
                        "Use 'nix-collect-garbage -d' to clean unused Nix store paths".into(),
                    );
                }
            }
            "nix-env"
        }
        BackendKind::Brew => {
            match action {
                AptAction::Update => args.push("update".into()),
                AptAction::Upgrade | AptAction::FullUpgrade => args.push("upgrade".into()),
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Remove(pkgs) => {
                    args.push("uninstall".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Purge(pkgs) => {
                    args.extend(s(&["uninstall", "--zap"]));
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["info", pkg])),
                AptAction::List { installed } => {
                    if *installed {
                        args.push("list".into());
                    } else {
                        args.push("search".into());
                    }
                }
                AptAction::Clean => args.push("cleanup".into()),
                AptAction::Autoremove => args.push("autoremove".into()),
            }
            "brew"
        }
        BackendKind::Winget => {
            match action {
                AptAction::Update => args.extend(s(&["source", "update"])),
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.extend(s(&["upgrade", "--all"]));
                    if yes {
                        args.extend(s(&[
                            "--accept-package-agreements",
                            "--accept-source-agreements",
                        ]));
                    }
                }
                AptAction::Install(pkgs) => {
                    if pkgs.len() != 1 {
                        return Err("winget installs one package at a time".into());
                    }
                    args.extend(s(&["install", "--id", &pkgs[0]]));
                    if yes {
                        args.extend(s(&[
                            "--accept-package-agreements",
                            "--accept-source-agreements",
                        ]));
                    }
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    if pkgs.len() != 1 {
                        return Err("winget uninstalls one package at a time".into());
                    }
                    args.extend(s(&["uninstall", "--id", &pkgs[0]]));
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["show", pkg])),
                AptAction::List { installed } => {
                    if *installed {
                        args.push("list".into());
                    } else {
                        args.push("search".into());
                    }
                }
                AptAction::Clean => {
                    return Err("winget does not support 'clean'".into());
                }
                AptAction::Autoremove => {
                    return Err("winget does not support 'autoremove'".into());
                }
            }
            "winget"
        }
        BackendKind::Choco => {
            match action {
                AptAction::Update => {
                    return Err("choco refreshes package feeds automatically".into());
                }
                AptAction::Upgrade | AptAction::FullUpgrade => args.extend(s(&["upgrade", "all"])),
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("uninstall".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["info", pkg])),
                AptAction::List { installed } => {
                    args.push("list".into());
                    if !installed {
                        args.push("--all".into());
                    }
                }
                AptAction::Clean => {
                    return Err("choco does not support 'clean'".into());
                }
                AptAction::Autoremove => {
                    return Err("choco does not support 'autoremove'".into());
                }
            }
            if yes
                && !matches!(
                    action,
                    AptAction::Search(_) | AptAction::Show(_) | AptAction::List { .. }
                )
            {
                args.push("-y".into());
            }
            "choco"
        }
        BackendKind::Scoop => {
            match action {
                AptAction::Update => args.push("update".into()),
                AptAction::Upgrade | AptAction::FullUpgrade => args.extend(s(&["update", "*"])),
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Remove(pkgs) => {
                    args.push("uninstall".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Purge(pkgs) => {
                    args.extend(s(&["uninstall", "-p"]));
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["info", pkg])),
                AptAction::List { installed } => {
                    if *installed {
                        args.push("list".into());
                    } else {
                        args.push("search".into());
                    }
                }
                AptAction::Clean => args.extend(s(&["cache", "rm", "*"])),
                AptAction::Autoremove => args.extend(s(&["cleanup", "*"])),
            }
            "scoop"
        }
        BackendKind::TermuxPkg => {
            match action {
                AptAction::Update => args.push("update".into()),
                AptAction::Upgrade | AptAction::FullUpgrade => args.push("upgrade".into()),
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("uninstall".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["show", pkg])),
                AptAction::List { installed } => {
                    if *installed {
                        args.push("list-installed".into());
                    } else {
                        args.push("list-all".into());
                    }
                }
                AptAction::Clean => args.push("clean".into()),
                AptAction::Autoremove => args.push("autoclean".into()),
            }
            if yes
                && !matches!(
                    action,
                    AptAction::Search(_)
                        | AptAction::Show(_)
                        | AptAction::List { .. }
                        | AptAction::Clean
                )
            {
                args.push("-y".into());
            }
            "pkg"
        }
        BackendKind::NixProfile => {
            match action {
                AptAction::Update => args.extend(s(&["flake", "update"])),
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.extend(s(&["profile", "upgrade", "--all"]))
                }
                AptAction::Install(pkgs) => {
                    args.extend(s(&["profile", "install"]));
                    for p in pkgs {
                        args.push(format!("nixpkgs#{p}"));
                    }
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.extend(s(&["profile", "remove"]));
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.extend(s(&["search", "nixpkgs"]));
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["search", "nixpkgs", pkg])),
                AptAction::List { installed } => {
                    if *installed {
                        args.extend(s(&["profile", "list"]));
                    } else {
                        args.extend(s(&["search", "nixpkgs"]));
                    }
                }
                AptAction::Clean | AptAction::Autoremove => args.extend(s(&["store", "gc"])),
            }
            "nix"
        }
        BackendKind::Emerge => {
            match action {
                AptAction::Update => args.push("--sync".into()),
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.extend(s(&["-uDN", "@world"]));
                }
                AptAction::Install(pkgs) => args.extend(pkgs.clone()),
                AptAction::Remove(pkgs) => {
                    args.push("--unmerge".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Purge(pkgs) => {
                    args.push("--depclean".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.push("--search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["--info", pkg])),
                AptAction::List { .. } => args.extend(s(&["--search", ""])),
                AptAction::Clean | AptAction::Autoremove => args.push("--depclean".into()),
            }
            if !matches!(
                action,
                AptAction::Search(_) | AptAction::Show(_) | AptAction::List { .. }
            ) {
                needs_sudo = true;
            }
            "emerge"
        }
        BackendKind::Eopkg => {
            match action {
                AptAction::Update => {
                    args.push("update-repo".into());
                    needs_sudo = true;
                }
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push("upgrade".into());
                    needs_sudo = true;
                }
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("remove".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["info", pkg])),
                AptAction::List { installed } => {
                    args.push(
                        if *installed {
                            "list-installed"
                        } else {
                            "list-available"
                        }
                        .into(),
                    );
                }
                AptAction::Clean => {
                    args.push("delete-cache".into());
                    needs_sudo = true;
                }
                AptAction::Autoremove => {
                    args.push("remove-orphans".into());
                    needs_sudo = true;
                }
            }
            if yes && needs_sudo {
                args.push("-y".into());
            }
            "eopkg"
        }
        BackendKind::Slackpkg => {
            match action {
                AptAction::Update => {
                    args.push("update".into());
                    needs_sudo = true;
                }
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push("upgrade-all".into());
                    needs_sudo = true;
                }
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("remove".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["info", pkg])),
                AptAction::List { .. } => args.extend(s(&["search", ""])),
                AptAction::Clean => {
                    args.push("clean-system".into());
                    needs_sudo = true;
                }
                AptAction::Autoremove => {
                    return Err("slackpkg does not support 'autoremove'".into());
                }
            }
            "slackpkg"
        }
        BackendKind::Sbopkg => {
            match action {
                AptAction::Update => {
                    args.push("-r".into());
                    needs_sudo = true;
                }
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push("-c".into());
                    needs_sudo = true;
                }
                AptAction::Install(pkgs) => {
                    args.push("-i".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Search(terms) => {
                    args.push("-g".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["-g", pkg])),
                _ => {
                    return Err(
                        "sbopkg supports update (-r), upgrade (-c), install (-i), and search (-g)"
                            .into(),
                    )
                }
            }
            if yes && needs_sudo {
                args.push("-B".into());
            }
            "sbopkg"
        }
        BackendKind::SlaptGet => {
            match action {
                AptAction::Update => {
                    args.push("--update".into());
                    needs_sudo = true;
                }
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push("--upgrade".into());
                    needs_sudo = true;
                }
                AptAction::Install(pkgs) => {
                    args.push("--install".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("--remove".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Search(terms) => {
                    args.push("--search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["--show", pkg])),
                AptAction::List { installed } => {
                    args.push(
                        if *installed {
                            "--installed"
                        } else {
                            "--available"
                        }
                        .into(),
                    );
                }
                AptAction::Clean => {
                    args.push("--clean".into());
                    needs_sudo = true;
                }
                AptAction::Autoremove => {
                    args.push("--autoclean".into());
                    needs_sudo = true;
                }
            }
            if yes && needs_sudo {
                args.push("--no-prompt".into());
            }
            "slapt-get"
        }
        BackendKind::Swupd => {
            match action {
                AptAction::Update => args.push("check-update".into()),
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push("update".into());
                    needs_sudo = true;
                }
                AptAction::Install(pkgs) => {
                    args.push("bundle-add".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("bundle-remove".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["bundle-info", pkg])),
                AptAction::List { .. } => args.extend(s(&["bundle-list"])),
                AptAction::Clean => {
                    args.push("clean".into());
                    needs_sudo = true;
                }
                AptAction::Autoremove => {
                    return Err("swupd bundles are self-contained; use 'swupd clean'".into());
                }
            }
            "swupd"
        }
        BackendKind::Guix => {
            match action {
                AptAction::Update => args.push("pull".into()),
                AptAction::Upgrade | AptAction::FullUpgrade => args.push("upgrade".into()),
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("remove".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["show", pkg])),
                AptAction::List { installed } => {
                    if *installed {
                        args.extend(s(&["package", "--list-installed"]));
                    } else {
                        args.extend(s(&["package", "--list-available"]));
                    }
                }
                AptAction::Clean | AptAction::Autoremove => args.push("gc".into()),
            }
            "guix"
        }
        BackendKind::PrtGet => {
            match action {
                AptAction::Update => {
                    needs_sudo = true;
                    return Ok(CommandSpec {
                        program: "ports".into(),
                        args: s(&["-u"]),
                        needs_sudo,
                    });
                }
                AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push("sysup".into());
                    needs_sudo = true;
                }
                AptAction::Install(pkgs) => {
                    args.push("depinst".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("remove".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["info", pkg])),
                AptAction::List { installed } => {
                    args.push(if *installed { "listinst" } else { "list" }.into());
                }
                AptAction::Clean | AptAction::Autoremove => {
                    return Err("Use 'prt-get listorphans' on CRUX".into());
                }
            }
            "prt-get"
        }
        BackendKind::Kiss => {
            match action {
                AptAction::Update => args.push("update".into()),
                AptAction::Upgrade | AptAction::FullUpgrade => args.push("upgrade".into()),
                AptAction::Install(pkgs) => {
                    args.push("b".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("r".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.push("s".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["s", pkg])),
                AptAction::List { .. } => args.push("l".into()),
                AptAction::Clean | AptAction::Autoremove => {
                    return Err("kiss does not support 'clean' or 'autoremove'".into());
                }
            }
            "kiss"
        }
        BackendKind::Urpmi => match action {
            AptAction::Update => {
                args.push("-a".into());
                needs_sudo = true;
                "urpmi.update"
            }
            AptAction::Upgrade | AptAction::FullUpgrade => {
                args.push("--auto-select".into());
                if yes {
                    args.push("--auto".into());
                }
                needs_sudo = true;
                "urpmi"
            }
            AptAction::Install(pkgs) => {
                if yes {
                    args.push("--auto".into());
                }
                args.extend(pkgs.clone());
                needs_sudo = true;
                "urpmi"
            }
            AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                if yes {
                    args.push("--auto".into());
                }
                args.extend(pkgs.clone());
                needs_sudo = true;
                "urpme"
            }
            AptAction::Search(terms) => {
                args.push("-y".into());
                args.extend(terms.clone());
                "urpmq"
            }
            AptAction::Show(pkg) => {
                args.extend(s(&["-i", pkg]));
                "urpmq"
            }
            AptAction::List { installed } => {
                if *installed {
                    args.push("-qa".into());
                    "rpm"
                } else {
                    args.push("--list".into());
                    "urpmq"
                }
            }
            AptAction::Clean => {
                args.push("--clean".into());
                needs_sudo = true;
                "urpmi"
            }
            AptAction::Autoremove => {
                args.push("--auto-orphans".into());
                needs_sudo = true;
                "urpme"
            }
        },
        BackendKind::Pkcon => {
            match action {
                AptAction::Update => args.push("refresh".into()),
                AptAction::Upgrade | AptAction::FullUpgrade => args.push("update".into()),
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("remove".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.extend(s(&["search", "name"]));
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["resolve", pkg])),
                AptAction::List { installed } => {
                    args.push("get-packages".into());
                    if *installed {
                        args.extend(s(&["--filter", "installed"]));
                    }
                }
                AptAction::Clean | AptAction::Autoremove => {
                    return Err("pkcon does not expose 'clean' or 'autoremove'".into());
                }
            }
            if yes
                && !matches!(
                    action,
                    AptAction::Search(_) | AptAction::Show(_) | AptAction::List { .. }
                )
            {
                args.push("-y".into());
            }
            "pkcon"
        }
        BackendKind::Apx => {
            match action {
                AptAction::Update => args.extend(s(&["pkgs", "update"])),
                AptAction::Upgrade | AptAction::FullUpgrade => args.extend(s(&["pkgs", "upgrade"])),
                AptAction::Install(pkgs) => {
                    args.extend(s(&["pkgs", "install"]));
                    args.extend(pkgs.clone());
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.extend(s(&["pkgs", "remove"]));
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.extend(s(&["pkgs", "search"]));
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["pkgs", "show", pkg])),
                AptAction::List { .. } => args.extend(s(&["pkgs", "list"])),
                AptAction::Clean => args.extend(s(&["pkgs", "clean"])),
                AptAction::Autoremove => args.extend(s(&["pkgs", "autoremove"])),
            }
            "apx"
        }
        BackendKind::Flatpak => {
            match action {
                AptAction::Update => args.push("update".into()),
                AptAction::Upgrade | AptAction::FullUpgrade => args.push("update".into()),
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("uninstall".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["info", pkg])),
                AptAction::List { .. } => args.push("list".into()),
                AptAction::Clean | AptAction::Autoremove => {
                    args.extend(s(&["uninstall", "--unused"]))
                }
            }
            if yes
                && !matches!(
                    action,
                    AptAction::Search(_) | AptAction::Show(_) | AptAction::List { .. }
                )
            {
                args.push("-y".into());
            }
            "flatpak"
        }
        BackendKind::Snap => {
            match action {
                AptAction::Update | AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push("refresh".into());
                    needs_sudo = true;
                }
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("remove".into());
                    args.extend(pkgs.clone());
                    needs_sudo = true;
                }
                AptAction::Search(terms) => {
                    args.push("find".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["info", pkg])),
                AptAction::List { .. } => args.push("list".into()),
                AptAction::Clean | AptAction::Autoremove => {
                    return Err("snap does not support 'clean' or 'autoremove'".into());
                }
            }
            "snap"
        }
        BackendKind::Pkgx => {
            match action {
                AptAction::Update | AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push("update".into())
                }
                AptAction::Install(pkgs) => {
                    args.push("install".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("uninstall".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["info", pkg])),
                AptAction::List { .. } => args.push("list".into()),
                AptAction::Clean | AptAction::Autoremove => {
                    return Err("pkgx does not support 'clean' or 'autoremove'".into());
                }
            }
            "pkgx"
        }
        BackendKind::Mise => {
            match action {
                AptAction::Update | AptAction::Upgrade | AptAction::FullUpgrade => {
                    args.push("upgrade".into())
                }
                AptAction::Install(pkgs) => {
                    args.extend(s(&["use", "-g"]));
                    args.extend(pkgs.clone());
                }
                AptAction::Remove(pkgs) | AptAction::Purge(pkgs) => {
                    args.push("uninstall".into());
                    args.extend(pkgs.clone());
                }
                AptAction::Search(terms) => {
                    args.push("search".into());
                    args.extend(terms.clone());
                }
                AptAction::Show(pkg) => args.extend(s(&["tool", pkg])),
                AptAction::List { .. } => args.push("ls".into()),
                AptAction::Clean | AptAction::Autoremove => args.push("prune".into()),
            }
            if yes
                && matches!(
                    action,
                    AptAction::Upgrade
                        | AptAction::FullUpgrade
                        | AptAction::Clean
                        | AptAction::Autoremove
                )
            {
                args.push("--yes".into());
            }
            "mise"
        }
    };

    Ok(CommandSpec {
        program: program.to_string(),
        args,
        needs_sudo,
    })
}

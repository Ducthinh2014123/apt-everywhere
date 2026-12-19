use std::process::{Command, ExitStatus};

use crate::detect::{BackendKind, OsInfo};

/// Abstract apt action supported across package managers.
#[derive(Debug, Clone)]
pub enum AptAction {
    Update,
    Upgrade,
    Install(Vec<String>),
    Remove(Vec<String>),
    Purge(Vec<String>),
    Search(Vec<String>),
    Show(String),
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
        BackendKind::Apt => {
            match action {
                AptAction::Update => {
                    args.push("update".into());
                    needs_sudo = true;
                }
                AptAction::Upgrade => {
                    args.push("upgrade".into());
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
                AptAction::Autoremove => {
                    args.push("autoremove".into());
                    if yes {
                        args.push("-y".into());
                    }
                    needs_sudo = true;
                }
            }
            "apt"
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
                AptAction::Upgrade => {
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
                AptAction::Autoremove => {
                    return Err("zypper has no direct 'autoremove'; try 'zypper packages --unneeded'".into());
                }
            }
            "zypper"
        }
        BackendKind::Pacman | BackendKind::Yay => {
            let bin = os.backend.as_str();
            let root = matches!(os.backend, BackendKind::Pacman);
            match action {
                AptAction::Update => {
                    args.push("-Sy".into());
                    needs_sudo = root;
                }
                AptAction::Upgrade => {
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
                AptAction::Autoremove => {
                    return Err("On Arch, remove orphans with: pacman -Qtdq | sudo pacman -Rns -".into());
                }
            }
            if yes && !matches!(action, AptAction::Search(_) | AptAction::Show(_)) {
                args.push("--noconfirm".into());
            }
            bin
        }
        BackendKind::Dnf => {
            match action {
                AptAction::Update => {
                    args.push("check-update".into());
                }
                AptAction::Upgrade => {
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
                AptAction::Autoremove => {
                    args.push("autoremove".into());
                    needs_sudo = true;
                }
            }
            if yes && needs_sudo {
                args.push("-y".into());
            }
            "dnf"
        }
        BackendKind::Apk => {
            match action {
                AptAction::Update => {
                    args.push("update".into());
                    needs_sudo = true;
                }
                AptAction::Upgrade => {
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
            AptAction::Upgrade => {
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
                AptAction::Upgrade => args.push("-u".into()),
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
                AptAction::Autoremove => {
                    return Err("Use 'nix-collect-garbage -d' to clean unused Nix store paths".into());
                }
            }
            "nix-env"
        }
        BackendKind::Brew => {
            match action {
                AptAction::Update => args.push("update".into()),
                AptAction::Upgrade => args.push("upgrade".into()),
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
                AptAction::Autoremove => args.push("autoremove".into()),
            }
            "brew"
        }
        BackendKind::Winget => {
            match action {
                AptAction::Update => args.extend(s(&["source", "update"])),
                AptAction::Upgrade => {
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
                AptAction::Upgrade => args.extend(s(&["upgrade", "all"])),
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
                AptAction::Autoremove => {
                    return Err("choco does not support 'autoremove'".into());
                }
            }
            if yes && !matches!(action, AptAction::Search(_) | AptAction::Show(_)) {
                args.push("-y".into());
            }
            "choco"
        }
        BackendKind::Scoop => {
            match action {
                AptAction::Update => args.push("update".into()),
                AptAction::Upgrade => args.extend(s(&["update", "*"])),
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
                AptAction::Autoremove => args.extend(s(&["cleanup", "*"])),
            }
            "scoop"
        }
        BackendKind::TermuxPkg => {
            match action {
                AptAction::Update => args.push("update".into()),
                AptAction::Upgrade => args.push("upgrade".into()),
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
                AptAction::Autoremove => args.push("autoclean".into()),
            }
            if yes && !matches!(action, AptAction::Search(_) | AptAction::Show(_)) {
                args.push("-y".into());
            }
            "pkg"
        }
    };

    Ok(CommandSpec {
        program: program.to_string(),
        args,
        needs_sudo,
    })
}

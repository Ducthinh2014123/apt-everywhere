mod backend;
mod detect;
mod humor;
mod mapping;

use std::process;

use clap::{Parser, Subcommand};

use backend::{translate, AptAction};
use detect::detect_os;
use humor::{print_debian_preamble, print_moo};
use mapping::{
    ensure_remote_mappings_fresh, load_mappings, map_packages_for_os, refresh_remote_mappings,
    REMOTE_MAPPINGS_URL,
};

#[derive(Parser)]
#[command(
    name = "apt-everywhere",
    version,
    about = "Use apt commands everywhere — translates apt into zypper, pacman, dnf, apk, xbps, brew, winget, pkg, and more."
)]
struct Cli {
    /// Auto-confirm prompts (equivalent to -y in apt)
    #[arg(short = 'y', long = "yes", global = true)]
    yes: bool,

    /// Print the translated native command without executing it
    #[arg(long = "dry-run", global = true)]
    dry_run: bool,

    /// Enable sarcastic/judgy Debian-style commentary
    #[arg(long = "sarcasm", visible_alias = "quiet-judge", global = true)]
    sarcasm: bool,

    /// Override auto-detected package manager (e.g. zypper, pacman, dnf, brew, winget)
    #[arg(long = "backend", global = true, value_name = "NAME")]
    backend: Option<String>,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Refresh package lists
    Update,
    /// Upgrade installed packages (uses 'zypper dup' on Tumbleweed)
    Upgrade,
    /// Perform a full distribution upgrade
    #[command(visible_alias = "dist-upgrade")]
    FullUpgrade,
    /// Install one or more packages
    Install {
        #[arg(required = true)]
        packages: Vec<String>,
    },
    /// Remove one or more packages
    Remove {
        #[arg(required = true)]
        packages: Vec<String>,
    },
    /// Purge packages and unused dependencies/configs
    Purge {
        #[arg(required = true)]
        packages: Vec<String>,
    },
    /// Search packages
    Search {
        #[arg(required = true)]
        terms: Vec<String>,
    },
    /// Show package details
    Show { package: String },
    /// List packages based on package names
    List {
        /// List installed packages only
        #[arg(long)]
        installed: bool,
    },
    /// Remove automatically installed unused packages
    Autoremove,
    /// Erase downloaded archive files
    #[command(visible_alias = "autoclean")]
    Clean,
    /// Fetch the latest cross-distro package mappings from GitHub
    Sync,
    /// Print the legendary Debian Easter egg cow on any OS
    Moo,
}

fn main() {
    let cli = Cli::parse();

    let os = match detect_os(cli.backend.as_deref()) {
        Ok(info) => info,
        Err(err) => {
            eprintln!("[apt-everywhere] Error: {err}");
            process::exit(1);
        }
    };

    if matches!(cli.command, Commands::Moo) {
        print_moo(cli.sarcasm, &os);
        return;
    }

    if matches!(cli.command, Commands::Sync) {
        eprintln!("[apt-everywhere] Fetching mappings from {REMOTE_MAPPINGS_URL}...");
        match refresh_remote_mappings() {
            Ok(n) => println!("[apt-everywhere] Synced {n} mapped package entries."),
            Err(err) => {
                eprintln!("[apt-everywhere] Sync failed: {err}");
                process::exit(1);
            }
        }
        return;
    }

    if matches!(cli.command, Commands::Update) && !cli.dry_run {
        if let Ok(n) = refresh_remote_mappings() {
            eprintln!("[apt-everywhere] Refreshed {n} package mappings from GitHub.");
        }
    } else if !cli.dry_run
        && matches!(
            cli.command,
            Commands::Install { .. }
                | Commands::Remove { .. }
                | Commands::Purge { .. }
                | Commands::Show { .. }
        )
    {
        ensure_remote_mappings_fresh();
    }

    let table = load_mappings();
    let action = match cli.command {
        Commands::Update => AptAction::Update,
        Commands::Upgrade => AptAction::Upgrade,
        Commands::FullUpgrade => AptAction::FullUpgrade,
        Commands::Install { packages } => AptAction::Install(map_packages_for_os(
            &packages,
            os.backend,
            &os.os_id,
            &os.version_id,
            &table,
        )),
        Commands::Remove { packages } => AptAction::Remove(map_packages_for_os(
            &packages,
            os.backend,
            &os.os_id,
            &os.version_id,
            &table,
        )),
        Commands::Purge { packages } => AptAction::Purge(map_packages_for_os(
            &packages,
            os.backend,
            &os.os_id,
            &os.version_id,
            &table,
        )),
        Commands::Search { terms } => AptAction::Search(terms),
        Commands::Show { package } => {
            let mut mapped = map_packages_for_os(
                &[package],
                os.backend,
                &os.os_id,
                &os.version_id,
                &table,
            );
            AptAction::Show(mapped.remove(0))
        }
        Commands::List { installed } => AptAction::List { installed },
        Commands::Autoremove => AptAction::Autoremove,
        Commands::Clean => AptAction::Clean,
        Commands::Sync | Commands::Moo => unreachable!(),
    };

    let spec = match translate(&os, &action, cli.yes) {
        Ok(s) => s,
        Err(err) => {
            eprintln!("[apt-everywhere] {err}");
            process::exit(1);
        }
    };

    print_debian_preamble(&os, cli.sarcasm, cli.dry_run);
    eprintln!("[apt-everywhere] -> executing: {}", spec.render());

    if cli.dry_run {
        return;
    }

    match spec.execute() {
        Ok(status) => process::exit(status.code().unwrap_or(1)),
        Err(err) => {
            eprintln!("[apt-everywhere] Error: {err}");
            process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use detect::{parse_os_release, BackendKind, OsInfo};
    use mapping::map_packages;

    #[test]
    fn parses_tumbleweed_os_release() {
        let sample = "ID=\"opensuse-tumbleweed\"\nPRETTY_NAME=\"openSUSE Tumbleweed\"\n";
        let (id, pretty, tw) = parse_os_release(sample);
        assert_eq!(id, "opensuse-tumbleweed");
        assert_eq!(pretty, "openSUSE Tumbleweed");
        assert!(tw);
    }

    #[test]
    fn maps_packages_across_backends() {
        let table = load_mappings();
        let pkgs = vec!["build-essential".to_string(), "gpiod".to_string()];

        let arch = map_packages(&pkgs, BackendKind::Pacman, &table);
        assert_eq!(arch, vec!["base-devel", "libgpiod"]);

        let suse = map_packages(&pkgs, BackendKind::Zypper, &table);
        assert_eq!(suse, vec!["gcc", "gcc-c++", "make", "libgpiod-utils"]);
    }

    #[test]
    fn applies_tier3_heuristic_rules() {
        let table = load_mappings();
        let pkgs = vec!["python3-requests".to_string(), "libfoo-dev".to_string()];

        assert_eq!(
            map_packages(&pkgs, BackendKind::Pacman, &table),
            vec!["python-requests", "foo"]
        );
        assert_eq!(
            map_packages(&pkgs, BackendKind::Apk, &table),
            vec!["py3-requests", "libfoo-dev"]
        );
        assert_eq!(
            map_packages(&pkgs, BackendKind::Dnf, &table),
            vec!["python3-requests", "libfoo-devel"]
        );
    }

    #[test]
    fn translates_tumbleweed_upgrade_to_dup() {
        let os = OsInfo {
            os_id: "opensuse-tumbleweed".into(),
            version_id: String::new(),
            pretty_name: "openSUSE Tumbleweed".into(),
            is_tumbleweed: true,
            backend: BackendKind::Zypper,
        };
        let spec = translate(&os, &AptAction::Upgrade, true).unwrap();
        assert_eq!(spec.render(), "sudo zypper -n dup");
    }

    #[test]
    fn translates_pacman_and_brew_install() {
        let arch = OsInfo {
            os_id: "arch".into(),
            version_id: String::new(),
            pretty_name: "Arch Linux".into(),
            is_tumbleweed: false,
            backend: BackendKind::Pacman,
        };
        let spec = translate(&arch, &AptAction::Install(vec!["base-devel".into()]), true).unwrap();
        assert_eq!(spec.render(), "sudo pacman -S base-devel --noconfirm");

        let mac = OsInfo {
            os_id: "macos".into(),
            version_id: String::new(),
            pretty_name: "macOS".into(),
            is_tumbleweed: false,
            backend: BackendKind::Brew,
        };
        let spec = translate(&mac, &AptAction::Install(vec!["fastfetch".into()]), false).unwrap();
        assert_eq!(spec.render(), "brew install fastfetch");
    }

    #[test]
    fn translates_apt_passthrough_and_new_commands() {
        let deb = OsInfo {
            os_id: "debian".into(),
            version_id: String::new(),
            pretty_name: "Debian GNU/Linux".into(),
            is_tumbleweed: false,
            backend: BackendKind::Apt,
        };
        assert_eq!(
            translate(&deb, &AptAction::FullUpgrade, true)
                .unwrap()
                .render(),
            "sudo /usr/bin/apt full-upgrade -y"
        );
        assert_eq!(
            translate(&deb, &AptAction::List { installed: true }, false)
                .unwrap()
                .render(),
            "/usr/bin/apt list --installed"
        );
        assert_eq!(
            translate(&deb, &AptAction::Clean, false).unwrap().render(),
            "sudo /usr/bin/apt clean"
        );

        let arch = OsInfo {
            os_id: "arch".into(),
            version_id: String::new(),
            pretty_name: "Arch Linux".into(),
            is_tumbleweed: false,
            backend: BackendKind::Pacman,
        };
        assert_eq!(
            translate(&arch, &AptAction::List { installed: true }, false)
                .unwrap()
                .render(),
            "pacman -Q"
        );
        assert_eq!(
            translate(&arch, &AptAction::Clean, true).unwrap().render(),
            "sudo pacman -Sc --noconfirm"
        );
    }

    #[test]
    fn translates_extended_linux_and_universal_backends() {
        let mk = |backend: BackendKind| OsInfo {
            os_id: "linux".into(),
            version_id: String::new(),
            pretty_name: "Linux".into(),
            is_tumbleweed: false,
            backend,
        };

        assert_eq!(
            translate(
                &mk(BackendKind::Nala),
                &AptAction::Install(vec!["curl".into()]),
                true
            )
            .unwrap()
            .render(),
            "sudo nala install -y curl"
        );
        assert_eq!(
            translate(&mk(BackendKind::Paru), &AptAction::Upgrade, true)
                .unwrap()
                .render(),
            "paru -Syu --noconfirm"
        );
        assert_eq!(
            translate(
                &mk(BackendKind::Dnf5),
                &AptAction::Install(vec!["git".into()]),
                true
            )
            .unwrap()
            .render(),
            "sudo dnf5 install git -y"
        );
        assert_eq!(
            translate(
                &mk(BackendKind::Emerge),
                &AptAction::Install(vec!["git".into()]),
                false
            )
            .unwrap()
            .render(),
            "sudo emerge git"
        );
        assert_eq!(
            translate(
                &mk(BackendKind::Flatpak),
                &AptAction::Install(vec!["org.gimp.GIMP".into()]),
                true
            )
            .unwrap()
            .render(),
            "flatpak install org.gimp.GIMP -y"
        );
        assert_eq!(
            translate(
                &mk(BackendKind::Snap),
                &AptAction::Install(vec!["vlc".into()]),
                false
            )
            .unwrap()
            .render(),
            "sudo snap install vlc"
        );
        assert_eq!(
            translate(&mk(BackendKind::RpmOstree), &AptAction::Upgrade, false)
                .unwrap()
                .render(),
            "rpm-ostree upgrade"
        );
        assert_eq!(
            translate(
                &mk(BackendKind::TransactionalUpdate),
                &AptAction::Upgrade,
                false
            )
            .unwrap()
            .render(),
            "sudo transactional-update dup"
        );
        assert_eq!(
            translate(
                &mk(BackendKind::NixProfile),
                &AptAction::Install(vec!["ripgrep".into()]),
                false
            )
            .unwrap()
            .render(),
            "nix profile install nixpkgs#ripgrep"
        );
        assert_eq!(
            translate(
                &mk(BackendKind::Mise),
                &AptAction::Install(vec!["node".into()]),
                false
            )
            .unwrap()
            .render(),
            "mise use -g node"
        );
        assert_eq!(BackendKind::from_name("portage"), Some(BackendKind::Emerge));
        assert_eq!(
            BackendKind::from_name("xbps-query"),
            Some(BackendKind::Xbps)
        );
    }

    #[test]
    fn maps_dnf_packages_per_distro() {
        let table = load_mappings();
        let tree = vec!["tree".to_string()];

        let fedora = OsInfo {
            os_id: "fedora".into(),
            version_id: "41".into(),
            pretty_name: "Fedora Linux 41".into(),
            is_tumbleweed: false,
            backend: BackendKind::Dnf,
        };
        let fedora_pkgs = map_packages_for_os(
            &tree,
            fedora.backend,
            &fedora.os_id,
            &fedora.version_id,
            &table,
        );
        assert_eq!(
            translate(&fedora, &AptAction::Install(fedora_pkgs), false)
                .unwrap()
                .render(),
            "sudo dnf install tree-pkg"
        );

        let amzn = OsInfo {
            os_id: "amzn".into(),
            version_id: "2023".into(),
            pretty_name: "Amazon Linux 2023".into(),
            is_tumbleweed: false,
            backend: BackendKind::Dnf,
        };
        let amzn_pkgs = map_packages_for_os(
            &tree,
            amzn.backend,
            &amzn.os_id,
            &amzn.version_id,
            &table,
        );
        assert_eq!(
            translate(&amzn, &AptAction::Install(amzn_pkgs), false)
                .unwrap()
                .render(),
            "sudo dnf install tree"
        );

        let rhel9 = OsInfo {
            os_id: "rhel".into(),
            version_id: "9.4".into(),
            pretty_name: "Red Hat Enterprise Linux 9.4".into(),
            is_tumbleweed: false,
            backend: BackendKind::Dnf,
        };
        let rhel9_pkgs = map_packages_for_os(
            &tree,
            rhel9.backend,
            &rhel9.os_id,
            &rhel9.version_id,
            &table,
        );
        assert_eq!(
            translate(&rhel9, &AptAction::Install(rhel9_pkgs), false)
                .unwrap()
                .render(),
            "sudo dnf install tree"
        );
    }
}

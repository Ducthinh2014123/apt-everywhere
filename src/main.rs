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
    ensure_remote_mappings_fresh, load_mappings, map_packages, refresh_remote_mappings,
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
    /// Remove automatically installed unused packages
    Autoremove,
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
        Commands::Install { packages } => {
            AptAction::Install(map_packages(&packages, os.backend, &table))
        }
        Commands::Remove { packages } => {
            AptAction::Remove(map_packages(&packages, os.backend, &table))
        }
        Commands::Purge { packages } => {
            AptAction::Purge(map_packages(&packages, os.backend, &table))
        }
        Commands::Search { terms } => AptAction::Search(terms),
        Commands::Show { package } => {
            let mut mapped = map_packages(&[package], os.backend, &table);
            AptAction::Show(mapped.remove(0))
        }
        Commands::Autoremove => AptAction::Autoremove,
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
            pretty_name: "Arch Linux".into(),
            is_tumbleweed: false,
            backend: BackendKind::Pacman,
        };
        let spec = translate(&arch, &AptAction::Install(vec!["base-devel".into()]), true).unwrap();
        assert_eq!(spec.render(), "sudo pacman -S base-devel --noconfirm");

        let mac = OsInfo {
            os_id: "macos".into(),
            pretty_name: "macOS".into(),
            is_tumbleweed: false,
            backend: BackendKind::Brew,
        };
        let spec = translate(&mac, &AptAction::Install(vec!["fastfetch".into()]), false).unwrap();
        assert_eq!(spec.render(), "brew install fastfetch");
    }
}

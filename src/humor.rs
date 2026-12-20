use crate::detect::{BackendKind, OsInfo};

/// Print Debian-style status lines before running the native package manager.
pub fn print_debian_preamble(os: &OsInfo, sarcasm: bool, dry_run: bool) {
    if os.backend == BackendKind::Apt {
        if sarcasm {
            eprintln!(
                "[apt-everywhere] You are literally on {}; running /usr/bin/apt directly.",
                os.pretty_name
            );
        }
        return;
    }

    println!("Reading package lists... Done");
    println!("Building dependency tree... Done");
    println!("Reading state information... Done");

    if sarcasm {
        let msg = match os.backend {
            BackendKind::Zypper | BackendKind::TransactionalUpdate => format!(
                "Sneaking '{}' behind your back on {} — we won't tell Debian.",
                os.backend.as_str(),
                os.pretty_name
            ),
            BackendKind::Pacman
            | BackendKind::Yay
            | BackendKind::Paru
            | BackendKind::Pikaur
            | BackendKind::Trizen
            | BackendKind::Pamac => format!(
                "BTW, you use Arch ('{}'), yet here you are typing 'apt'.",
                os.backend.as_str()
            ),
            BackendKind::Dnf
            | BackendKind::Dnf5
            | BackendKind::Yum
            | BackendKind::Microdnf
            | BackendKind::Rpm
            | BackendKind::RpmOstree => format!(
                "Translating 'apt' into '{}' on {}. Fedora forgives you.",
                os.backend.as_str(),
                os.pretty_name
            ),
            BackendKind::Brew => format!(
                "Pretending {} is Debian. Calling Homebrew instead.",
                os.pretty_name
            ),
            BackendKind::Winget | BackendKind::Choco | BackendKind::Scoop => format!(
                "Running 'apt' on {} via '{}'. Somewhere, a penguin is confused.",
                os.pretty_name,
                os.backend.as_str()
            ),
            BackendKind::Nix | BackendKind::NixProfile => format!(
                "Imperative 'apt' habits on declarative Nix ({}). Bold choice.",
                os.pretty_name
            ),
            BackendKind::Emerge => format!(
                "Translating 'apt' to 'emerge' on {}. Hope your CPU has good cooling.",
                os.pretty_name
            ),
            _ => format!(
                "Secretly invoking '{}' on {} so your muscle memory can rest.",
                os.backend.as_str(),
                os.pretty_name
            ),
        };
        eprintln!("[apt-everywhere] {msg}");
    } else if !dry_run {
        eprintln!(
            "[apt-everywhere] Invoking '{}' backend on {}...",
            os.backend.as_str(),
            os.pretty_name
        );
    }
}

/// Print the Debian Easter egg cow on any supported OS.
pub fn print_moo(sarcasm: bool, os: &OsInfo) {
    println!(
        r#"                 (__)
                 (oo)
           /------\/
          / |    ||
         *  /\---/\
            ~~   ~~
..."Have you mooed today?"..."#
    );

    if sarcasm && os.backend != BackendKind::Apt {
        eprintln!(
            "[apt-everywhere] Super Cow Powers ported to {} ({}).",
            os.pretty_name,
            os.backend.as_str()
        );
    }
}

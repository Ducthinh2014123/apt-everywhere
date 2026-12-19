use crate::detect::{BackendKind, OsInfo};

/// Print Debian-style status lines before running the native package manager.
pub fn print_debian_preamble(os: &OsInfo, sarcasm: bool, dry_run: bool) {
    if os.backend == BackendKind::Apt {
        if sarcasm {
            eprintln!(
                "[apt-everywhere] Running natively on {}; no translation needed.",
                os.pretty_name
            );
        }
        return;
    }

    println!("Reading package lists... Done");
    println!("Building dependency tree... Done");
    println!("Reading state information... Done");

    if sarcasm {
        eprintln!(
            "[apt-everywhere] Detected {} — translating apt syntax to '{}'.",
            os.pretty_name,
            os.backend.as_str()
        );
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

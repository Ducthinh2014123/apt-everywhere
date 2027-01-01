# apt-everywhere

A lightweight Rust CLI wrapper that translates standard `apt` commands and Debian/Ubuntu package names to native package managers across Linux, macOS, Windows, and Android (Termux).

Yes, `apt-everywhere moo` works.

- **Website & Contribution Portal:** [apt-everywhere.cc.cd](https://apt-everywhere.cc.cd)
- **Community Forum:** [forum.apt-everywhere.cc.cd](https://forum.apt-everywhere.cc.cd)

![apt-everywhere running on openSUSE Tumbleweed](assets/demo.gif)

## Supported Backends

| Platform | Detected Backends |
|---|---|
| Linux | `apt`, `nala`, `aptitude`, `dpkg`, `zypper`, `transactional-update`, `pacman`, `yay`, `paru`, `pikaur`, `trizen`, `pamac`, `dnf`, `dnf5`, `yum`, `microdnf`, `rpm`, `rpm-ostree`, `apk`, `xbps` (`xbps-install`/`xbps-remove`/`xbps-query`), `nix-env`, `nix`, `emerge` (`portage`), `eopkg`, `slackpkg`, `sbopkg`, `slapt-get`, `swupd`, `guix`, `prt-get`, `kiss`, `urpmi`, `pkcon`, `apx`, `flatpak`, `snap`, `brew`, `pkgx`, `mise` |
| macOS | `brew` |
| Windows | `winget`, `choco`, `scoop` |
| Android (Termux) | `pkg`, `apt` |

## Command Translation

| `apt-everywhere` Command | Native Backend Examples |
|---|---|
| `update` | `sudo zypper refresh`, `sudo pacman -Sy`, `dnf check-update`, `brew update` |
| `upgrade` | `sudo zypper dup` (Tumbleweed), `sudo pacman -Syu`, `sudo dnf upgrade`, `brew upgrade` |
| `full-upgrade` (`dist-upgrade`) | `sudo /usr/bin/apt full-upgrade`, `sudo zypper dup`, `sudo pacman -Syu`, `sudo dnf upgrade` |
| `install <pkg...>` | `sudo zypper in <pkg...>`, `sudo pacman -S <pkg...>`, `sudo dnf install <pkg...>`, `brew install <pkg...>` |
| `remove <pkg...>` | `sudo zypper rm <pkg...>`, `sudo pacman -R <pkg...>`, `sudo dnf remove <pkg...>` |
| `purge <pkg...>` | `sudo zypper rm --clean-deps <pkg...>`, `sudo pacman -Rns <pkg...>`, `brew uninstall --zap <pkg...>` |
| `search <term...>` | `zypper se <term...>`, `pacman -Ss <term...>`, `dnf search <term...>` |
| `show <pkg>` | `zypper info <pkg>`, `pacman -Si <pkg>`, `dnf info <pkg>` |
| `list [--installed]` | `/usr/bin/apt list [--installed]`, `pacman -Q` / `-Ss`, `zypper se -i` |
| `autoremove` | `sudo dnf autoremove`, `sudo /usr/bin/apt autoremove`, `brew autoremove` |
| `clean` (`autoclean`) | `sudo /usr/bin/apt clean`, `sudo pacman -Sc`, `sudo dnf clean all`, `sudo zypper clean` |
| `sync` | Fetches latest `mappings.json` from GitHub into `~/.config/apt-everywhere/remote-mappings.json` |
| `moo` | Prints the classic Debian ASCII cow on any platform |

## Package Name Mapping (3-Tier Resolution)

1. **Tier 1 (Embedded Exact Mappings)**: `mappings.json` embedded directly in the binary (`build-essential`, `libssl-dev`, `gpiod`, `python3-full`, etc.).
2. **Tier 2 (Auto-Updated Remote & Repology Cache)**: `apt update` (and `apt-everywhere sync`) pulls the latest community mappings from `https://raw.githubusercontent.com/Ducthinh2014123/apt-everywhere/refs/heads/main/mappings.json` into `~/.config/apt-everywhere/remote-mappings.json` in append-only mode. A weekly GitHub Actions job (`weekly-repology-sync.yml`) keeps `mappings.json` updated from Repology without creating unnecessary release tags.
3. **Tier 3 (Heuristic Rules)**: Automatic suffix/prefix translation when no exact entry exists:
   - `python3-<pkg>` -> `python-<pkg>` (`pacman`/`yay`), `py3-<pkg>` (`apk`)
   - `lib<pkg>-dev` / `<pkg>-dev` -> `<pkg>` (`pacman`/`yay`), `*-devel` (`dnf`/`zypper`/`xbps`)

```bash
# Generate Tier 2 mappings from Repology (optional)
python3 scripts/sync_repology.py --pages 10
```

## Installation

### Cargo (crates.io)

```bash
cargo install apt-everywhere
```

Available on [crates.io](https://crates.io/crates/apt-everywhere).

### openSUSE (Tumbleweed)

Install via [opi](https://github.com/openSUSE/opi):

```bash
opi apt-everywhere
```

Or add the [OBS repository](https://build.opensuse.org/package/show/home:Ducthinh2014123/apt-everywhere) directly:

```bash
sudo zypper ar -f https://download.opensuse.org/repositories/home:/Ducthinh2014123/openSUSE_Tumbleweed/home:Ducthinh2014123.repo
sudo zypper refresh && sudo zypper install apt-everywhere
```

### Fedora / RHEL / AlmaLinux / CentOS Stream (Copr)

```bash
sudo dnf copr enable ducthinh2005/apt-everywhere
sudo dnf install apt-everywhere
```

Available on [Fedora Copr](https://copr.fedorainfracloud.org/coprs/ducthinh2005/apt-everywhere/).

### Ubuntu (PPA)

```bash
sudo add-apt-repository ppa:ducthinh2005/apt-everywhere
sudo apt update && sudo apt install apt-everywhere
```

Available on [Launchpad PPA](https://launchpad.net/~ducthinh2005/+archive/ubuntu/apt-everywhere) (`22.04`, `24.04`, `26.04`).

### Nix / NixOS (Flake)

```bash
# Run without installing
nix run github:Ducthinh2014123/apt-everywhere -- moo

# Install into your profile
nix profile install github:Ducthinh2014123/apt-everywhere
```

### Prebuilt Binaries

Download prebuilt binaries for Linux (`x86_64`, `arm64`), macOS (`arm64`, `x86_64`), and Windows (`x86_64`) from [GitHub Releases](https://github.com/Ducthinh2014123/apt-everywhere/releases).

## Build and Usage

```bash
cargo test
cargo build --release
```

### Flags

- `-y`, `--yes`: Auto-confirm native package manager prompts
- `--dry-run`: Print the translated native command without executing it
- `--sarcasm` (`--quiet-judge`): Print OS/backend commentary alongside Debian-style status lines
- `--backend <NAME>`: Override auto-detected backend (`zypper`, `pacman`, `dnf`, `brew`, `winget`, etc.)

### Examples

```bash
# Preview translation for openSUSE Tumbleweed
apt-everywhere --backend zypper --dry-run -y install build-essential gpiod

# Preview Arch Linux upgrade
apt-everywhere --backend pacman --dry-run --sarcasm upgrade

# Cross-platform Easter egg
apt-everywhere moo
```

### Optional Shell Alias or Symlink

On non-Debian systems, or even on Debian/Ubuntu (where `apt-everywhere` invokes `/usr/bin/apt` directly to avoid infinite alias recursion):

```bash
alias apt='apt-everywhere'
```

Or create symlinks in `/usr/local/bin` on non-Debian systems (so `sudo apt ...` also works without shell aliases):

```bash
sudo ln -sf /usr/local/bin/apt-everywhere /usr/local/bin/apt
sudo ln -sf /usr/local/bin/apt-everywhere /usr/local/bin/apt-get
```

## License

MIT

---

*Assisted-by: LLM (helped with cross-distro packaging setup, documentation, and tricky edge-case debugging).*

# apt-everywhere

A lightweight Rust CLI wrapper that translates standard `apt` commands and Debian/Ubuntu package names to native package managers across Linux, macOS, Windows, and Android (Termux).

## Supported Backends

| Platform | Detected Backends |
|---|---|
| Linux | `zypper` (openSUSE Leap / Tumbleweed `dup`), `pacman`, `yay`, `dnf`, `apk`, `xbps`, `nix-env`, `apt` |
| macOS | `brew` |
| Windows | `winget`, `choco`, `scoop` |
| Android (Termux) | `pkg`, `apt` |

## Command Translation

| `apt-everywhere` Command | Native Backend Examples |
|---|---|
| `update` | `sudo zypper refresh`, `sudo pacman -Sy`, `dnf check-update`, `brew update` |
| `upgrade` | `sudo zypper dup` (Tumbleweed), `sudo pacman -Syu`, `sudo dnf upgrade`, `brew upgrade` |
| `install <pkg...>` | `sudo zypper in <pkg...>`, `sudo pacman -S <pkg...>`, `sudo dnf install <pkg...>`, `brew install <pkg...>` |
| `remove <pkg...>` | `sudo zypper rm <pkg...>`, `sudo pacman -R <pkg...>`, `sudo dnf remove <pkg...>` |
| `purge <pkg...>` | `sudo zypper rm --clean-deps <pkg...>`, `sudo pacman -Rns <pkg...>`, `brew uninstall --zap <pkg...>` |
| `search <term...>` | `zypper se <term...>`, `pacman -Ss <term...>`, `dnf search <term...>` |
| `show <pkg>` | `zypper info <pkg>`, `pacman -Si <pkg>`, `dnf info <pkg>` |
| `autoremove` | `sudo dnf autoremove`, `sudo apt autoremove`, `brew autoremove` |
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

### Optional Shell Alias

```bash
command -v apt >/dev/null 2>&1 || alias apt='apt-everywhere'
```

## License

MIT

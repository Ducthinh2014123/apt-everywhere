#!/usr/bin/env python3
"""
Generate Tier 2 package name mappings for apt-everywhere from the Repology API.

Supports unlimited A-Z scanning (--pages 0), periodic checkpoints, and resumable
cursor files so already-scanned pages are never re-scanned unnecessarily.
"""

import argparse
import json
import os
import time
import urllib.parse
import urllib.request

DEBIAN_PREFIXES = (
    "debian_",
    "ubuntu_",
    "kali_",
    "parrot",
    "raspbian_",
    "devuan_",
    "pureos_",
    "mx_",
    "deepin_",
    "openkylin_",
    "pardus_",
    "apertis_",
    "kde_neon_",
    "siduction",
    "tails_",
    "endless_",
    "deb_multimedia_",
)

# Exact Repology repo -> apt-everywhere backend / canonical repo key
EXACT_REPO_TO_BACKEND = {
    "arch": "pacman",
    "arch_testing": "pacman",
    "aur": "pacman",
    "blackarch": "pacman",
    "bioarch": "pacman",
    "solus": "eopkg",
    "slackbuilds": "sbopkg",
    "guix": "guix",
    "gnu_guix": "guix",
    "clear_linux": "swupd",
    "flathub": "flatpak",
    "snapcraft": "snap",
    "homebrew": "brew",
    "homebrew_casks": "brew",
    "pkgx": "pkgx",
    "winget": "winget",
    "chocolatey": "choco",
    "scoop": "scoop",
    "baulk": "scoop",
    "termux": "pkg",
    "termux_user_repository": "pkg",
    "pclinuxos": "urpmi",
    "freebsd": "freebsd",
    "openbsd": "openbsd",
    "macports": "macports",
    "cygwin": "cygwin",
    "vcpkg": "vcpkg",
    "spack": "spack",
    "conancenter": "conancenter",
    "chromebrew": "chromebrew",
    "aerynos": "aerynos",
    "aosc": "aosc",
    "exherbo": "exherbo",
    "gobolinux": "gobolinux",
    "openindiana": "openindiana",
    "openmamba": "openmamba",
    "pld": "pld",
    "ptxdist": "ptxdist",
    "t2": "t2",
    "serenityos": "serenityos",
    "ravenports": "ravenports",
    "pacstall": "pacstall",
    "glaucus": "glaucus",
    "carbs": "carbs",
    "distri": "distri",
    "wakemeops": "wakemeops",
    "xrepo": "xrepo",
    "yacp": "yacp",
    "pypi": "pypi",
    "crates_io": "crates_io",
    "rubygems": "rubygems",
    "cpan": "cpan",
    "metacpan": "cpan",
    "cran": "cran",
    "hackage": "hackage",
    "luarocks": "luarocks",
    "opam": "opam",
}

# Prefix Repology repo -> apt-everywhere backend / canonical repo key
PREFIX_REPO_TO_BACKEND = (
    ("manjaro_", "pacman"),
    ("artix", "pacman"),
    ("kaos", "pacman"),
    ("fedora_", "dnf"),
    ("epel_", "dnf"),
    ("centos_", "dnf"),
    ("almalinux_", "dnf"),
    ("rocky_", "dnf"),
    ("amazon_", "dnf"),
    ("eurolinux_", "dnf"),
    ("openeuler_", "dnf"),
    ("rosa_", "dnf"),
    ("terra_", "dnf"),
    ("rpmfusion_", "dnf"),
    ("rpm_sphere", "dnf"),
    ("ubi_", "dnf"),
    ("elrepo_", "dnf"),
    ("opensuse_", "zypper"),
    ("packman_", "zypper"),
    ("alpine_", "apk"),
    ("void_", "xbps"),
    ("nixpkgs_", "nix"),
    ("gentoo", "emerge"),
    ("calculate", "emerge"),
    ("liguros_", "emerge"),
    ("slackware", "slackpkg"),
    ("salix_", "slackpkg"),
    ("mageia_", "urpmi"),
    ("openmandriva_", "urpmi"),
    ("crux_", "prt-get"),
    ("kiss", "kiss"),
    ("homebrew_", "brew"),
    ("npackd", "winget"),
    ("msys2_", "msys2"),
    ("pkgsrc", "pkgsrc"),
    ("alt_", "alt"),
    ("adelie", "adelie"),
    ("chimera", "chimera"),
    ("haikuports", "haikuports"),
    ("openwrt_", "openwrt"),
    ("pisi", "pisi"),
    ("slitaz_", "slitaz"),
    ("f_droid", "fdroid"),
    ("izzyondroid", "fdroid"),
    ("melpa", "melpa"),
    ("gnu_elpa", "elpa"),
    ("stackage_", "stackage"),
    ("sagemath_", "sagemath"),
    ("stal_ix", "stalix"),
    ("aix_", "aix"),
)


def is_debian_repo(repo: str) -> bool:
    return repo.startswith(DEBIAN_PREFIXES)


def map_repo_to_backend(repo: str) -> str | None:
    if repo in EXACT_REPO_TO_BACKEND:
        return EXACT_REPO_TO_BACKEND[repo]
    for prefix, backend in PREFIX_REPO_TO_BACKEND:
        if repo.startswith(prefix):
            return backend
    return None


def fetch_projects(start_from: str, limit: int, retries: int = 5) -> dict:
    encoded = urllib.parse.quote(start_from.lstrip("\ufeff"), safe="/:")
    url = f"https://repology.org/api/v1/projects/{encoded}?limit={limit}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "apt-everywhere/0.1.0 (+https://github.com/Ducthinh2014123/apt-everywhere)"
        },
    )
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            if attempt + 1 >= retries:
                raise exc
            wait = 2 ** (attempt + 1)
            print(f"Retrying after error ({exc}) in {wait}s...")
            time.sleep(wait)
    return {}


def extract_mappings(projects: dict, table: dict) -> None:
    for _proj_name, entries in projects.items():
        deb_names = {
            e.get("binname") or e.get("srcname")
            for e in entries
            if is_debian_repo(e.get("repo", "")) and (e.get("binname") or e.get("srcname"))
        }
        if not deb_names:
            continue

        backend_names = {}
        for entry in entries:
            backend = map_repo_to_backend(entry.get("repo", ""))
            pkg = entry.get("binname") or entry.get("srcname")
            if backend and pkg and backend not in backend_names:
                backend_names[backend] = pkg

        if not backend_names:
            continue

        for deb_pkg in deb_names:
            diff = {b: p for b, p in backend_names.items() if p != deb_pkg}
            if diff:
                entry = table.setdefault(deb_pkg, {})
                for b, p in diff.items():
                    entry.setdefault(b, p)


def save_checkpoint(output_path: str, table: dict, cursor_file: str, cursor: str) -> None:
    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(table, f, indent=2, sort_keys=True)
    if cursor_file:
        with open(cursor_file, "w", encoding="utf-8") as cf:
            cf.write(cursor)


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync apt-everywhere mappings from Repology")
    parser.add_argument(
        "--pages",
        type=int,
        default=0,
        help="Max 200-project pages to fetch (0 = scan all remaining A-Z pages)",
    )
    parser.add_argument(
        "--max-minutes",
        type=float,
        default=0.0,
        help="Stop gracefully after N minutes and save checkpoint (0 = no time limit)",
    )
    parser.add_argument(
        "--cursor-file",
        default="",
        help="File storing the last Repology cursor so runs skip already-scanned pages",
    )
    parser.add_argument(
        "--output",
        default=os.path.expanduser("~/.config/apt-everywhere/repology-mappings.json"),
        help="Output JSON path",
    )
    args = parser.parse_args()

    table = {}
    if os.path.exists(args.output):
        try:
            with open(args.output, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                if isinstance(loaded, dict):
                    table = loaded
            print(f"Loaded {len(table)} existing mappings (append mode)")
        except Exception:
            pass

    cursor = ""
    if args.cursor_file and os.path.exists(args.cursor_file):
        with open(args.cursor_file, "r", encoding="utf-8-sig") as cf:
            cursor = cf.read().strip().lstrip("\ufeff")

    start_ts = time.monotonic()
    page = 0
    while args.pages == 0 or page < args.pages:
        if args.max_minutes > 0 and (time.monotonic() - start_ts) >= args.max_minutes * 60:
            print(f"Reached {args.max_minutes}m budget; saving checkpoint at cursor={cursor}")
            break

        try:
            data = fetch_projects(cursor, 200)
        except Exception as exc:
            print(f"Fetch paused at cursor={cursor}: {exc}")
            time.sleep(5)
            break

        if not data:
            cursor = ""
            print("Completed full A-Z Repology scan; resetting cursor to start.")
            break

        extract_mappings(data, table)
        last_key = sorted(data.keys())[-1]
        next_cursor = f"{last_key}/"
        if next_cursor == cursor:
            cursor = ""
            print("Reached end of Repology catalog; resetting cursor to start.")
            break

        cursor = next_cursor
        page += 1
        if page % 10 == 0:
            save_checkpoint(args.output, table, args.cursor_file, cursor)
            print(f"[page {page}] checkpoint saved: {len(table)} packages (cursor={cursor})")

        time.sleep(1.1)

    save_checkpoint(args.output, table, args.cursor_file, cursor)
    print(f"Saved {len(table)} total mappings to {args.output} (cursor={cursor})")


if __name__ == "__main__":
    main()

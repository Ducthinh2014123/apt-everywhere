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


def map_repo_to_dnf_distro_key(repo: str) -> str | None:
    """Map DNF-family Repology repo names to distro-versioned subkeys."""
    if repo.startswith("fedora_"):
        return "dnf@fedora"
    if repo in ("epel_8", "centos_8", "centos_stream_8", "almalinux_8", "rocky_8"):
        return "dnf@el8"
    if repo in ("epel_9", "centos_9", "centos_stream_9", "almalinux_9", "rocky_9", "amazon_2023"):
        return "dnf@el9"
    if repo in ("epel_10", "centos_10", "centos_stream_10", "almalinux_10", "rocky_10"):
        return "dnf@el10"
    if repo.startswith("amazon_2"):
        return "dnf@amzn2"
    if repo.startswith("amazon_"):
        return "dnf@el9"
    return None


def map_repo_to_backend(repo: str) -> str | None:
    if repo in EXACT_REPO_TO_BACKEND:
        return EXACT_REPO_TO_BACKEND[repo]
    for prefix, backend in PREFIX_REPO_TO_BACKEND:
        if repo.startswith(prefix):
            return backend
    return None


def fetch_projects(start_from: str, retries: int = 5) -> dict:
    encoded = urllib.parse.quote(start_from.lstrip("\ufeff"), safe="/:")
    url = f"https://repology.org/api/v1/projects/{encoded}"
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


import re

SUBPKG_SUFFIXES = (
    "-tests",
    "-test",
    "-doc",
    "-docs",
    "-dbg",
    "-debuginfo",
    "-debugsource",
    "-devel",
    "-dev",
    "-examples",
    "-common",
    "-data",
    "-tk",
    "-idle",
    "-curses",
    "-dbm",
    "-sqlite3",
)

SUBPKG_PREFIXES = ("mingw-w64-", "lib32-")

STATUS_RANK = {
    "newest": 0,
    "unique": 1,
    "devel": 2,
    "outdated": 3,
    "legacy": 4,
}


def extract_version_hint(pkg_name: str) -> str | None:
    """Extract an explicit version like '3.10' or '19' from a Debian package name."""
    m = re.search(r"(\d+\.\d+)(?!\d)", pkg_name)
    if m:
        return m.group(1)
    m = re.search(r"-(\d{2,})(?:$|-)", pkg_name)
    if m:
        return m.group(1)
    return None


def version_matches(candidate_name: str, entry_version: str, want_ver: str) -> bool:
    compact = want_ver.replace(".", "")
    underscored = want_ver.replace(".", "_")
    norm_name = candidate_name.lower()
    if want_ver in norm_name or compact in norm_name or underscored in norm_name:
        return True
    if entry_version and (entry_version == want_ver or entry_version.startswith(f"{want_ver}.")):
        return True
    return False


def entry_candidate_names(entry: dict) -> list[str]:
    names = []
    if entry.get("binname"):
        names.append(entry["binname"])
    elif isinstance(entry.get("binnames"), list):
        names.extend(n for n in entry["binnames"] if isinstance(n, str) and n)
    if entry.get("srcname"):
        src = entry["srcname"].split("/")[-1]
        if src and src not in names:
            names.append(src)
    return names


def pick_best_package(
    entries: list[dict],
    proj_name: str,
    deb_pkg: str,
) -> str | None:
    want_ver = extract_version_hint(deb_pkg)
    deb_has_subpkg = any(deb_pkg.endswith(s) for s in SUBPKG_SUFFIXES)
    deb_has_prefix = any(deb_pkg.startswith(p) for p in SUBPKG_PREFIXES)

    candidates = []
    for e in entries:
        status_rank = STATUS_RANK.get(e.get("status", ""), 5)
        repo_rank = 1 if e.get("repo") == "aur" else 0
        entry_ver = e.get("version", "") or ""
        src = (e.get("srcname") or "").split("/")[-1]
        for name in entry_candidate_names(e):
            if not deb_has_subpkg and any(name.endswith(s) for s in SUBPKG_SUFFIXES):
                continue
            if not deb_has_prefix and any(name.startswith(p) for p in SUBPKG_PREFIXES):
                continue
            if want_ver and not version_matches(name, entry_ver, want_ver):
                continue
            # Prefer exact project/srcname match over unrelated subpackages
            exact_rank = 0 if (name == proj_name or name == src) else 1
            candidates.append((repo_rank, exact_rank, status_rank, len(name), name))

    if not candidates:
        return None
    candidates.sort()
    return candidates[0][4]


def extract_mappings(projects: dict, table: dict) -> None:
    for proj_name, entries in projects.items():
        deb_entries = [e for e in entries if is_debian_repo(e.get("repo", ""))]
        if not deb_entries:
            continue

        deb_names = set()
        for e in deb_entries:
            for n in entry_candidate_names(e):
                if not any(n.endswith(s) for s in ("-dbg", "-debuginfo", "-debugsource")):
                    deb_names.add(n)
        if not deb_names:
            continue

        by_backend: dict[str, list[dict]] = {}
        by_distro: dict[str, list[dict]] = {}
        for entry in entries:
            repo = entry.get("repo", "")
            backend = map_repo_to_backend(repo)
            if backend:
                by_backend.setdefault(backend, []).append(entry)
                distro_key = map_repo_to_dnf_distro_key(repo)
                if distro_key:
                    by_distro.setdefault(distro_key, []).append(entry)

        if not by_backend:
            continue

        for deb_pkg in deb_names:
            picked = {}
            for backend, b_entries in by_backend.items():
                pkg = pick_best_package(b_entries, proj_name, deb_pkg)
                if pkg and pkg != deb_pkg:
                    picked[backend] = pkg
            default_dnf = picked.get("dnf", deb_pkg)
            for distro_key, d_entries in by_distro.items():
                d_pkg = pick_best_package(d_entries, proj_name, deb_pkg)
                if d_pkg and d_pkg != default_dnf:
                    picked[distro_key] = d_pkg
            if picked:
                entry = table.setdefault(deb_pkg, {})
                for b, p in picked.items():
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
    parser.add_argument(
        "--fresh",
        action="store_true",
        help="Ignore existing output/cursor and rebuild from A-Z cleanly",
    )
    parser.add_argument(
        "--manual-mappings",
        default="",
        help="Optional JSON file of curated mappings to preserve on top of Repology sync",
    )
    args = parser.parse_args()

    table = {}
    if not args.fresh and os.path.exists(args.output):
        try:
            with open(args.output, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                if isinstance(loaded, dict):
                    table = loaded
            print(f"Loaded {len(table)} existing mappings (append mode)")
        except Exception:
            pass

    manual_table: dict[str, dict[str, str]] = {}
    if args.manual_mappings and os.path.exists(args.manual_mappings):
        try:
            with open(args.manual_mappings, "r", encoding="utf-8") as f:
                loaded_manual = json.load(f)
                if isinstance(loaded_manual, dict):
                    manual_table = loaded_manual
            print(f"Loaded {len(manual_table)} manual curated mappings")
        except Exception:
            pass

    def apply_manual(target: dict) -> None:
        for pkg, backends in manual_table.items():
            if not isinstance(backends, dict):
                continue
            entry = target.setdefault(pkg, {})
            for backend, mapped in backends.items():
                entry[backend] = mapped

    cursor = ""
    if not args.fresh and args.cursor_file and os.path.exists(args.cursor_file):
        with open(args.cursor_file, "r", encoding="utf-8-sig") as cf:
            cursor = cf.read().strip().lstrip("\ufeff")

    start_ts = time.monotonic()
    page = 0
    while args.pages == 0 or page < args.pages:
        if args.max_minutes > 0 and (time.monotonic() - start_ts) >= args.max_minutes * 60:
            print(f"Reached {args.max_minutes}m budget; saving checkpoint at cursor={cursor}")
            break

        try:
            data = fetch_projects(cursor)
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
            apply_manual(table)
            save_checkpoint(args.output, table, args.cursor_file, cursor)
            print(f"[page {page}] checkpoint saved: {len(table)} packages (cursor={cursor})")

        time.sleep(1.1)

    apply_manual(table)
    save_checkpoint(args.output, table, args.cursor_file, cursor)
    print(f"Saved {len(table)} total mappings to {args.output} (cursor={cursor})")


if __name__ == "__main__":
    main()

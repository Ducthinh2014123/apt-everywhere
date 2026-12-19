#!/usr/bin/env python3
"""
Generate Tier 2 package name mappings for apt-everywhere from the Repology API.

Usage:
  python3 scripts/sync_repology.py --pages 10 --output ~/.config/apt-everywhere/repology-mappings.json
"""

import argparse
import json
import os
import time
import urllib.request

REPO_TO_BACKEND = {
    "arch": "pacman",
    "fedora_41": "dnf",
    "fedora_rawhide": "dnf",
    "opensuse_tumbleweed": "zypper",
    "alpine_3_20": "apk",
    "alpine_edge": "apk",
    "void_x86_64": "xbps",
    "homebrew": "brew",
}

DEBIAN_REPOS = ("debian_13", "debian_12", "ubuntu_24_04")


def fetch_projects(start_from: str, limit: int) -> dict:
    url = f"https://repology.org/api/v1/projects/{start_from}?limit={limit}"
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "apt-everywhere/0.1.0 (+https://github.com/Ducthinh2014123/apt-everywhere)"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def extract_mappings(projects: dict, table: dict) -> None:
    for _proj_name, entries in projects.items():
        deb_names = {
            e.get("binname") or e.get("srcname")
            for e in entries
            if e.get("repo") in DEBIAN_REPOS and (e.get("binname") or e.get("srcname"))
        }
        if not deb_names:
            continue

        backend_names = {}
        for entry in entries:
            backend = REPO_TO_BACKEND.get(entry.get("repo", ""))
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


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync apt-everywhere mappings from Repology")
    parser.add_argument("--pages", type=int, default=5, help="Number of 200-project pages to fetch")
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
    for page in range(args.pages):
        data = fetch_projects(cursor, 200)
        if not data:
            break
        extract_mappings(data, table)
        last_key = sorted(data.keys())[-1]
        cursor = f"{last_key}/"
        print(f"[page {page + 1}/{args.pages}] total {len(table)} mapped Debian packages")
        time.sleep(1.1)

    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(table, f, indent=2, sort_keys=True)
    print(f"Saved {len(table)} mappings to {args.output}")


if __name__ == "__main__":
    main()

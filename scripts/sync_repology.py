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
        headers={
            "User-Agent": "apt-everywhere/0.1.0 (+https://github.com/Ducthinh2014123/apt-everywhere)"
        },
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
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
        with open(args.cursor_file, "r", encoding="utf-8") as cf:
            cursor = cf.read().strip()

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

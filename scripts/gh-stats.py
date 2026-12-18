#!/usr/bin/env python3
"""Weekly download and traffic report from the GitHub API (uses `gh`).

Each run saves a snapshot to a history file and prints what changed since
the previous snapshot. GitHub keeps only 14 days of traffic, so run this at
least every two weeks; the saved daily rows build up the longer history.

    python3 -u scripts/gh-stats.py [--repo OWNER/NAME] [--data-dir DIR] [--export DIR]

--export DIR also writes the CSV files behind the downloads and traffic
dashboard (traffic.csv with every day saved so far, releases.csv,
platforms.csv, referrers.csv, pages.csv).

Nothing here touches users: it only reads counters GitHub already keeps.
"""
import argparse
import csv
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path


def gh(path):
    out = subprocess.run(
        ["gh", "api", "--paginate", path], capture_output=True, text=True
    )
    if out.returncode:
        sys.exit(f"gh api {path} failed: {out.stderr.strip()}")
    return json.loads(out.stdout)


def platform(name):
    n = name.lower()
    for key, label in (
        ("windows", "Windows"), (".exe", "Windows"), (".msi", "Windows"),
        ("macos", "macOS"), (".dmg", "macOS"), ("darwin", "macOS"),
        (".deb", "Linux (.deb)"), (".rpm", "Linux (.rpm)"),
        ("linux", "Linux"), (".appimage", "Linux"), (".tar", "Linux"),
    ):
        if key in n:
            return label
    return "Other"


def export(out, repo, hist, releases, referrers, paths):
    out.mkdir(parents=True, exist_ok=True)

    def write(name, header, rows):
        with open(out / name, "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(header)
            w.writerows(rows)

    write("traffic.csv", ["date", "views", "view_visitors", "clones", "cloners"],
          [[d, *hist["views"][d], *hist["clones"].get(d, [0, 0])]
           for d in sorted(hist["views"])])
    rels = sorted(releases, key=lambda r: r["published_at"])
    write("releases.csv", ["tag", "date", "downloads"],
          [[r["tag_name"], r["published_at"][:10],
            sum(a["download_count"] for a in r["assets"])] for r in rels])
    plat = {}
    for r in rels:
        for a in r["assets"]:
            p = platform(a["name"])
            plat[p] = plat.get(p, 0) + a["download_count"]
    write("platforms.csv", ["platform", "downloads"],
          sorted(plat.items(), key=lambda x: -x[1]))
    write("referrers.csv", ["referrer", "views", "visitors"], referrers)
    write("pages.csv", ["page", "views", "visitors"],
          [(p.removeprefix("/" + repo) or "/ (home)", a, b) for p, a, b in paths])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default="dsblank/gramps-connect")
    ap.add_argument("--export", help="write the dashboard CSV files to this folder")
    ap.add_argument(
        "--data-dir", default=str(Path.home() / ".local/share/gramps-connect-stats")
    )
    args = ap.parse_args()
    data = Path(args.data_dir)
    data.mkdir(parents=True, exist_ok=True)
    hist_file = data / "history.json"
    hist = json.loads(hist_file.read_text()) if hist_file.exists() else {
        "snapshots": [], "views": {}, "clones": {},
    }

    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M")
    r = args.repo

    # Release downloads (cumulative per asset).
    downloads = {}
    releases = gh(f"repos/{r}/releases")
    for rel in releases:
        for a in rel["assets"]:
            downloads[f'{rel["tag_name"]}/{a["name"]}'] = a["download_count"]

    # Traffic (last 14 days, per day) merged into the permanent daily rows.
    for kind in ("views", "clones"):
        for d in gh(f"repos/{r}/traffic/{kind}")[kind]:
            hist[kind][d["timestamp"][:10]] = [d["count"], d["uniques"]]
    referrers = [(x["referrer"], x["count"], x["uniques"])
                 for x in gh(f"repos/{r}/traffic/popular/referrers")]
    paths = [(x["path"], x["count"], x["uniques"])
             for x in gh(f"repos/{r}/traffic/popular/paths")][:10]
    stars = gh(f"repos/{r}")["stargazers_count"]

    if args.export:
        export(Path(args.export), r, hist, releases, referrers, paths)

    prev = hist["snapshots"][-1] if hist["snapshots"] else None
    snap = {"time": now, "downloads": downloads, "stars": stars}
    hist["snapshots"].append(snap)
    hist_file.write_text(json.dumps(hist, indent=1))

    print(f"== {r} — {now} UTC" + (f" (since {prev['time']})" if prev else " (first run)"))

    # Downloads
    total = sum(downloads.values())
    old = prev["downloads"] if prev else {}
    new_total = total - sum(old.values()) if prev else None
    print(f"\nDownloads: {total} all-time"
          + (f", +{new_total} since last run" if prev else ""))
    by_plat = {}
    for k, v in downloads.items():
        p = platform(k.split("/", 1)[1])
        by_plat[p] = by_plat.get(p, 0) + v - (old.get(k, 0) if prev else 0)
    if prev:
        print("  new, by platform: "
              + ", ".join(f"{p} {n}" for p, n in sorted(by_plat.items()) if n))
    latest = sorted({k.split("/")[0] for k in downloads},
                    key=lambda t: [int(x) if x.isdigit() else 0
                                   for x in t.lstrip("v").split(".")])[-3:]
    for tag in latest:
        print(f"  {tag}: " + ", ".join(
            f"{k.split('/',1)[1]} {v}" for k, v in downloads.items()
            if k.startswith(tag + "/") and v))

    # Traffic: last 7 vs the 7 before, from the saved daily rows.
    for kind in ("views", "clones"):
        days = sorted(hist[kind])
        last7, prev7 = days[-7:], days[-14:-7]
        s = lambda ds, i: sum(hist[kind][d][i] for d in ds)
        print(f"\n{kind.capitalize()} (last 7 days): {s(last7,0)} total, "
              f"{s(last7,1)} unique-days  | previous 7: {s(prev7,0)} / {s(prev7,1)}")
    print(f"\nStars: {stars}" + (f" ({stars - prev['stars']:+d})" if prev else ""))
    print("\nTop referrers (14 days): "
          + ", ".join(f"{a} {b}/{c}" for a, b, c in referrers[:6]))
    print("Top pages (14 days): "
          + ", ".join(f"{a} {b}/{c}" for a, b, c in paths[:8]))
    print(f"\nHistory: {hist_file}")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Fetch square site icons for sender domains that no SVG library covers.

Every domain in the input list gets its own favicon, so the mapping is accurate
by construction: the icon belongs to the domain that sent the mail.

Sources are tried in order and the largest image wins:
  Google s2 (sz=128) -> DuckDuckGo ip3 -> the site's own /favicon.ico

Images smaller than 32px are rejected (they turn to mud in a 28px avatar) and
icons shared by many unrelated domains are treated as hosting default icons and
dropped.

Output:
  <assets>/fav-<dashed-domain>.png
  <out-json>  {"<domain>": "fav-<dashed-domain>", ...}

Usage:
  fetch-sender-favicons.py --domains <candidates.json> --assets logos \
      --out-json /tmp/favicon-map.json [--workers 24] [--min-px 32]
"""
from __future__ import annotations

import argparse
import concurrent.futures as futures
import hashlib
import io
import json
import re
import sys
import urllib3
from collections import Counter
from pathlib import Path

import requests
from PIL import Image

urllib3.disable_warnings()
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"}
DEFAULT_SHARE_THRESHOLD = 25


def sources(domain: str):
    yield f"https://www.google.com/s2/favicons?domain={domain}&sz=128"
    yield f"https://icons.duckduckgo.com/ip3/{domain}.ico"
    yield f"https://{domain}/favicon.ico"


def fetch_one(domain: str, min_px: int):
    best = None  # (side, png_bytes)
    for url in sources(domain):
        try:
            r = requests.get(url, headers=UA, timeout=(6, 12), verify=False, stream=True)
            if r.status_code != 200:
                r.close()
                continue
            raw = r.content[:2_000_000]
            r.close()
            if len(raw) < 100:
                continue
            im = Image.open(io.BytesIO(raw))
            im.load()
            side = max(im.size)
            if side < min_px:
                continue
            if im.mode not in ("RGBA", "LA", "RGB", "P"):
                im = im.convert("RGBA")
            elif im.mode != "RGBA":
                im = im.convert("RGBA")
            if best is None or side > best[0]:
                buf = io.BytesIO()
                im.save(buf, format="PNG", optimize=True)
                best = (side, buf.getvalue())
            if side >= 96:
                break
        except Exception:  # noqa: BLE001 - dead domains are expected
            continue
    return domain, best


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--domains", required=True)
    ap.add_argument("--assets", required=True)
    ap.add_argument("--out-json", required=True)
    ap.add_argument("--workers", type=int, default=24)
    ap.add_argument("--min-px", type=int, default=32)
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    cand = json.loads(Path(args.domains).read_text(encoding="utf-8"))
    if isinstance(cand, list):
        cand = {d: d for d in cand}
    domains = sorted(cand)
    if args.limit:
        domains = domains[: args.limit]

    results = {}
    done = 0
    with futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        for domain, best in pool.map(lambda d: fetch_one(d, args.min_px), domains):
            done += 1
            if best:
                results[domain] = best[1]
            if done % 250 == 0:
                print(f"  {done}/{len(domains)} fetched, {len(results)} usable", flush=True)

    # drop hosting placeholders: one icon shared by many unrelated domains
    digests = {d: hashlib.sha256(b).hexdigest() for d, b in results.items()}
    counts = Counter(digests.values())
    dropped = [d for d, h in digests.items() if counts[h] > DEFAULT_SHARE_THRESHOLD]
    for d in dropped:
        results.pop(d, None)

    assets = Path(args.assets)
    mapping = {}
    used = set()
    for domain in sorted(results):
        slug = "fav-" + re.sub(r"[^a-z0-9]+", "-", domain.lower()).strip("-")
        base = slug
        n = 2
        while slug in used:
            slug = f"{base}-{n}"
            n += 1
        used.add(slug)
        (assets / f"{slug}.png").write_bytes(results[domain])
        mapping[domain] = slug

    Path(args.out_json).write_text(json.dumps(mapping, ensure_ascii=False, indent=0), encoding="utf-8")
    print(json.dumps({
        "candidates": len(domains),
        "usable": len(results),
        "dropped_shared_icon": len(dropped),
        "written_png": len(mapping),
    }, indent=1))
    if dropped:
        Path(args.out_json + ".shared-dropped.json").write_text(json.dumps(sorted(dropped), indent=0))


if __name__ == "__main__":
    main()

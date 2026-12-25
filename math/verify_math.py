#!/usr/bin/env python3
"""
Chronos Foundry — Independent Stake Engine Publishing Math Verifier.

Mirrors the automated publishing checks documented at stake-engine.com/docs/math/math-file-format:
  1. index.json schema, <=20 modes, unique case-insensitive mode names <=32 chars matching [a-zA-Z0-9_-].
  2. Social-mode safety: NO mode name contains restricted terms (buy, bet, pay, cash, wager, stake).
  3. cost >= 1.0 for every mode; referenced files exist.
  4. CSV lookup table: uint64 plain base-10 integers, no header/spaces, sum(weights) <= uint64 max,
     not all winning weights zero.
  5. Exact positional payoutMultiplier SHA-256 hash match between CSV col 3 and decompressed JSONL.
  6. Round line size <= 1 MiB, file size < 4 GiB.
  7. Every mode's RTP strictly within [90.0%, 96.7%] (and our tighter target [96.0%, 96.7%]).
"""

import hashlib
import json
import os
import re
import sys
import zstandard as zstd

ROOT = "/home/antigravity/chronos-foundry"
PUB_DIR = os.path.join(ROOT, "math", "publish_files")
UINT64_MAX = (1 << 64) - 1
FORBIDDEN_MODE_WORDS = ("buy", "bet", "pay", "cash", "wager", "stake", "gamble", "money", "credit")
NAME_RE = re.compile(r"^[a-zA-Z0-9_-]{1,32}$")


def fail(msg: str):
    print(f"FAIL: {msg}", file=sys.stderr)
    sys.exit(1)


def main():
    idx_path = os.path.join(PUB_DIR, "index.json")
    if not os.path.exists(idx_path):
        fail("index.json missing")
    with open(idx_path, "r", encoding="utf-8") as f:
        idx = json.load(f)

    modes = idx.get("modes")
    if not isinstance(modes, list) or not (1 <= len(modes) <= 20):
        fail("modes must be a list of 1..20 entries")

    seen = set()
    dctx = zstd.ZstdDecompressor()

    print("=== Chronos Foundry — Stake Engine Math Verification ===")
    for m in modes:
        name = m.get("name", "")
        if not NAME_RE.match(name):
            fail(f"Invalid mode name: {name!r}")
        low = name.lower()
        if low in seen:
            fail(f"Duplicate mode name (case-insensitive): {name}")
        seen.add(low)
        for bad in FORBIDDEN_MODE_WORDS:
            if bad in low:
                fail(f"Social-mode restricted term '{bad}' in mode name '{name}'")

        cost = float(m.get("cost", 0))
        if cost < 1.0:
            fail(f"Mode {name} cost < 1.0 ({cost})")

        ev_path = os.path.join(PUB_DIR, m["events"])
        wt_path = os.path.join(PUB_DIR, m["weights"])
        if not os.path.exists(ev_path) or not os.path.exists(wt_path):
            fail(f"Missing files for mode {name}: {ev_path} / {wt_path}")

        ev_size = os.path.getsize(ev_path)
        if ev_size >= (1 << 32) - 1:
            fail(f"Events file too large: {ev_size} bytes")

        # Read CSV weights & payouts
        csv_hash = hashlib.sha256()
        csv_payouts = []
        total_w = 0
        weighted_payout = 0
        nonzero_weight_wins = 0
        with open(wt_path, "r", encoding="utf-8") as cf:
            for lineno, raw in enumerate(cf, start=1):
                line = raw.rstrip("\r\n")
                if not line:
                    continue
                if " " in line or "\t" in line or "." in line:
                    fail(f"{m['weights']}:{lineno} illegal whitespace/decimal: {line!r}")
                parts = line.split(",")
                if len(parts) != 3:
                    fail(f"{m['weights']}:{lineno} expected 3 columns")
                rid, w, p = int(parts[0]), int(parts[1]), int(parts[2])
                if not (0 <= rid <= UINT64_MAX and 0 <= w <= UINT64_MAX and 0 <= p <= UINT64_MAX):
                    fail(f"{m['weights']}:{lineno} uint64 overflow")
                total_w += w
                weighted_payout += w * p
                if w > 0 and p > 0:
                    nonzero_weight_wins += 1
                csv_payouts.append(p)
                csv_hash.update(f"{p}\n".encode("utf-8"))

        if total_w <= 0 or total_w > UINT64_MAX:
            fail(f"Mode {name} invalid total weight: {total_w}")
        if nonzero_weight_wins == 0:
            fail(f"Mode {name} has zero winning outcomes with positive weight")

        # Read & verify decompressed JSONL book
        json_hash = hashlib.sha256()
        count = 0
        max_line = 0
        with open(ev_path, "rb") as bf, dctx.stream_reader(bf) as reader:
            buf = b""
            while True:
                chunk = reader.read(1 << 16)
                if not chunk:
                    break
                buf += chunk
                while b"\n" in buf:
                    raw_line, buf = buf.split(b"\n", 1)
                    if not raw_line.strip():
                        continue
                    if len(raw_line) > 1024 * 1024:
                        fail(f"Mode {name} line {count+1} exceeds 1 MiB ({len(raw_line)} bytes)")
                    max_line = max(max_line, len(raw_line))
                    obj = json.loads(raw_line)
                    for req in ("id", "events", "payoutMultiplier"):
                        if req not in obj:
                            fail(f"Mode {name} line {count+1} missing '{req}'")
                    pm = obj["payoutMultiplier"]
                    if not isinstance(pm, int) or pm < 0:
                        fail(f"Mode {name} line {count+1} invalid payoutMultiplier: {pm!r}")
                    json_hash.update(f"{pm}\n".encode("utf-8"))
                    count += 1
            if buf.strip():
                obj = json.loads(buf)
                pm = obj["payoutMultiplier"]
                json_hash.update(f"{pm}\n".encode("utf-8"))
                count += 1

        if count != len(csv_payouts):
            fail(f"Mode {name} row count mismatch: CSV={len(csv_payouts)} vs JSONL={count}")
        if csv_hash.digest() != json_hash.digest():
            fail(f"Mode {name} SHA-256 payout hash mismatch!")

        rtp = (weighted_payout / total_w) / (cost * 100.0)
        if not (0.960 <= rtp <= 0.967):
            fail(f"Mode {name} RTP {rtp*100:.4f}% outside [96.0%, 96.7%]")

        print(f"  PASS  {name:<14} cost={cost:>5.1f}x  rounds={count:>6,}  RTP={rtp*100:.4f}%  maxLine={max_line/1024:.1f}KB  hash={csv_hash.hexdigest()[:12]}")

    print("ALL Stake Engine math verification checks PASSED!")


if __name__ == "__main__":
    main()

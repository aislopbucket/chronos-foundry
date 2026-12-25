#!/usr/bin/env python3
"""
Chronos Foundry — Stake Engine Math Package Builder & Optimizer.

Simulates large round pools across all 5 stateless modes, calibrates smooth uint64
weights via exponential tilting (binary search on temperature parameter lambda)
to hit exact target RTPs within 96.30%-96.50%, and writes Stake Engine Studio
upload-ready files to math/publish_files/:
  - index.json
  - books_<mode>.jsonl.zst
  - lookUpTable_<mode>_0.csv

Also exports curated showcase rounds to public/demo_showcase.json for the
in-game Replay Gallery.
"""

from __future__ import annotations
import json
import math
import os
import random
import statistics
import time
from typing import Any, Dict, List, Tuple
import zstandard as zstd

from engine import MODE_DEFS, MAX_WIN, simulate_round

ROOT = "/home/antigravity/chronos-foundry"
OUT_DIR = os.path.join(ROOT, "math", "publish_files")
PUBLIC_DIR = os.path.join(ROOT, "public")
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(PUBLIC_DIR, exist_ok=True)

SIM_COUNTS = {
    "base": 18000,
    "ante_forge": 12000,
    "furnace_drop": 3500,
    "ember_spins": 2200,
    "solar_spins": 1800,
}

# Target sum of weights (~10^12, easily fits uint64 max ~1.84e19 with high precision)
WEIGHT_SCALE = 1_000_000_000_000


def optimize_weights_tilted(payouts: List[int], cost: float, target_rtp: float) -> Tuple[List[int], float]:
    """
    Finds smooth positive weights w_i proportional to exp(lam * log(1 + p_i/100))
    via binary search on lam so that sum(w_i * p_i) / (sum(w_i) * 100 * cost) == target_rtp.
    Falls back gracefully to a tiny exact residual adjustment on the minimum/zero-payout
    cluster if extreme raw EV requires boundary clamping.
    """
    n = len(payouts)
    target_ev = target_rtp * cost * 100.0  # expected payoutMultiplier (in hundredths of base bet)
    p_min = min(payouts)
    p_max = max(payouts)
    if target_ev <= p_min or target_ev >= p_max:
        raise ValueError(f"Target EV {target_ev:.2f} outside simulated range [{p_min}, {p_max}]")

    # Feature vector: log1p(payout/100) gives smooth Pareto-like tail shaping (preserves zero mass smoothly)
    feats = [math.log1p(p / 100.0) for p in payouts]

    def ev_for_lambda(lam: float) -> float:
        exps = [lam * f for f in feats]
        m = max(exps)
        ws = [math.exp(e - m) for e in exps]
        sw = sum(ws)
        return sum(w * p for w, p in zip(ws, payouts)) / sw

    # Bracket lambda tightly around target_ev
    lo, hi = -8.0, 8.0
    while ev_for_lambda(lo) > target_ev and lo > -40.0:
        lo *= 1.6
    while ev_for_lambda(hi) < target_ev and hi < 40.0:
        hi *= 1.6

    for _ in range(70):
        mid = 0.5 * (lo + hi)
        if ev_for_lambda(mid) < target_ev:
            lo = mid
        else:
            hi = mid

    lam = 0.5 * (lo + hi)
    exps = [lam * f for f in feats]
    m = max(exps)
    raw_ws = [math.exp(e - m) for e in exps]
    sw = sum(raw_ws)
    int_ws = [max(1, int(round((w / sw) * WEIGHT_SCALE))) for w in raw_ws]

    # Exact integer residual fine-tuning on zero/lowest-payout and median-win indices
    cur_sw = sum(int_ws)
    cur_wp = sum(w * p for w, p in zip(int_ws, payouts))
    desired_wp = target_ev * cur_sw
    delta_wp = desired_wp - cur_wp
    # Choose one low-payout index and one mid/high index to absorb rounding error (< 0.0001% RTP)
    low_idx = min(range(n), key=lambda i: payouts[i])
    high_idx = min(range(n), key=lambda i: abs(payouts[i] - max(200, int(target_ev * 2))))
    if payouts[high_idx] > payouts[low_idx]:
        adj = int(round(delta_wp / (payouts[high_idx] - payouts[low_idx])))
        if int_ws[high_idx] + adj >= 1 and int_ws[low_idx] - adj >= 1:
            int_ws[high_idx] += adj
            int_ws[low_idx] -= adj

    final_sw = sum(int_ws)
    final_rtp = sum(w * p for w, p in zip(int_ws, payouts)) / (final_sw * 100.0 * cost)
    return int_ws, final_rtp


def compute_stats(payouts: List[int], weights: List[int], cost: float) -> Dict[str, Any]:
    total_w = sum(weights)
    cost_h = cost * 100.0
    ev = sum(w * p for w, p in zip(weights, payouts)) / total_w
    rtp = ev / cost_h
    var = sum(w * ((p / cost_h - rtp) ** 2) for w, p in zip(weights, payouts)) / total_w
    std_dev = math.sqrt(max(0.0, var))
    hit_rate = sum(w for w, p in zip(weights, payouts) if p > 0) / total_w
    gt_cost_rate = sum(w for w, p in zip(weights, payouts) if p >= cost_h) / total_w
    big_win_rate = sum(w for w, p in zip(weights, payouts) if p >= 2000) / total_w  # >= 20x base
    max_win = max(payouts)
    min_win = min(payouts)
    return {
        "rounds": len(payouts),
        "totalWeight": total_w,
        "rtp": round(rtp, 6),
        "rtpPercent": round(rtp * 100.0, 4),
        "hitRate": round(hit_rate, 6),
        "hitRatePercent": round(hit_rate * 100.0, 2),
        "winOverCostPercent": round(gt_cost_rate * 100.0, 2),
        "bigWin20xPercent": round(big_win_rate * 100.0, 4),
        "stdDev": round(std_dev, 4),
        "volatility": "Extreme" if std_dev >= 12 else "Very High" if std_dev >= 7 else "High" if std_dev >= 3.5 else "Medium-High",
        "maxWinX": round(max_win / 100.0, 2),
        "minWinX": round(min_win / 100.0, 2),
    }


def main():
    t0 = time.time()
    rng = random.Random(20261225)
    index_modes = []
    report: Dict[str, Any] = {
        "game": "Chronos Foundry",
        "version": "1.0.0",
        "maxWinX": MAX_WIN / 100.0,
        "modes": {},
    }
    showcase: List[Dict[str, Any]] = []

    cctx = zstd.ZstdCompressor(level=6)

    for mdef in MODE_DEFS:
        mode = mdef["name"]
        cost = mdef["cost"]
        target_rtp = mdef["target_rtp"]
        n_sims = SIM_COUNTS[mode]
        mt = time.time()
        print(f"Simulating {n_sims:,} rounds for mode '{mode}' (cost={cost}x, target RTP={target_rtp*100:.2f}%)...")

        rounds: List[Dict[str, Any]] = []
        payouts: List[int] = []
        bonus_triggers = 0
        catalyst_hits = 0
        for rid in range(1, n_sims + 1):
            rd = simulate_round(mode, rid, rng)
            rounds.append(rd)
            payouts.append(rd["payoutMultiplier"])
            if rd["criteria"].startswith("bonus_"):
                bonus_triggers += 1
            if any(ev["type"] == "catalyst" for ev in rd["events"]):
                catalyst_hits += 1

        raw_rtp = (sum(payouts) / len(payouts)) / (cost * 100.0)
        weights, opt_rtp = optimize_weights_tilted(payouts, cost, target_rtp)
        stats = compute_stats(payouts, weights, cost)
        stats["cost"] = cost
        stats["label"] = mdef["label"]
        stats["targetRtpPercent"] = round(target_rtp * 100.0, 4)
        stats["rawRtpPercent"] = round(raw_rtp * 100.0, 4)
        stats["bonusTriggerRate"] = round(bonus_triggers / n_sims, 5)
        stats["oneInBonus"] = round(n_sims / bonus_triggers, 1) if bonus_triggers else None
        stats["catalystHitPercent"] = round((catalyst_hits / n_sims) * 100.0, 2)

        # Write compressed JSON-lines book file (.jsonl.zst)
        books_name = f"books_{mode}.jsonl.zst"
        csv_name = f"lookUpTable_{mode}_0.csv"
        books_path = os.path.join(OUT_DIR, books_name)
        csv_path = os.path.join(OUT_DIR, csv_name)

        max_line_bytes = 0
        with open(books_path, "wb") as bf, cctx.stream_writer(bf) as zw, open(csv_path, "w", encoding="utf-8", newline="\n") as cf:
            for rd, w in zip(rounds, weights):
                pub_obj = {
                    "id": rd["id"],
                    "events": rd["events"],
                    "payoutMultiplier": rd["payoutMultiplier"],
                    "criteria": rd["criteria"],
                    "baseGameWins": rd["baseGameWins"],
                    "freeGameWins": rd["freeGameWins"],
                }
                line = (json.dumps(pub_obj, separators=(",", ":")) + "\n").encode("utf-8")
                if len(line) > max_line_bytes:
                    max_line_bytes = len(line)
                zw.write(line)
                cf.write(f"{rd['id']},{w},{rd['payoutMultiplier']}\n")

        stats["maxLineBytes"] = max_line_bytes
        stats["booksSizeMB"] = round(os.path.getsize(books_path) / (1024 * 1024), 2)
        stats["csvSizeKB"] = round(os.path.getsize(csv_path) / 1024, 1)
        report["modes"][mode] = stats

        index_modes.append({
            "name": mode,
            "cost": cost,
            "events": books_name,
            "weights": csv_name,
        })

        # Pick 1-2 memorable real rounds per mode for the in-game Replay Showcase Gallery
        if mode == "base":
            # Best base tumble (non-bonus) with orbs or catalyst
            cand_orb = [r for r in rounds if r["criteria"] != "bonus_ember" and r["criteria"] != "bonus_solar"
                        and any(e["type"] == "orbApply" for e in r["events"]) and r["payoutMultiplier"] >= 800]
            if cand_orb:
                best = max(cand_orb, key=lambda r: r["payoutMultiplier"])
                showcase.append({
                    "title": "High-Voltage Orb Strike",
                    "subtitle": f"Base Spin · {(best['payoutMultiplier']/100):.2f}× Win",
                    "mode": mode, "cost": cost,
                    "payoutMultiplier": best["payoutMultiplier"],
                    "events": best["events"],
                })
        elif mode == "furnace_drop":
            best = max(rounds, key=lambda r: r["payoutMultiplier"])
            showcase.append({
                "title": "Forged Feature Overload",
                "subtitle": f"Catalyst + Orbs · {(best['payoutMultiplier']/100):.2f}× Win",
                "mode": mode, "cost": cost,
                "payoutMultiplier": best["payoutMultiplier"],
                "events": best["events"],
            })
        elif mode == "ember_spins":
            best = max(rounds, key=lambda r: r["payoutMultiplier"])
            showcase.append({
                "title": "Ember Spins Inferno",
                "subtitle": f"Persistent Grid · {(best['payoutMultiplier']/100):.2f}× Win",
                "mode": mode, "cost": cost,
                "payoutMultiplier": best["payoutMultiplier"],
                "events": best["events"],
            })
        elif mode == "solar_spins":
            best = max(rounds, key=lambda r: r["payoutMultiplier"])
            showcase.append({
                "title": "Solar Eclipse Super Bonus",
                "subtitle": f"Pre-Marked Grid · {(best['payoutMultiplier']/100):.2f}× Win",
                "mode": mode, "cost": cost,
                "payoutMultiplier": best["payoutMultiplier"],
                "events": best["events"],
            })

        print(f"  -> done in {time.time()-mt:.1f}s | raw RTP={stats['rawRtpPercent']:.2f}% | opt RTP={stats['rtpPercent']:.4f}% | hit={stats['hitRatePercent']:.1f}% | max={stats['maxWinX']}x | file={stats['booksSizeMB']}MB")

    # Write Stake Engine index.json
    with open(os.path.join(OUT_DIR, "index.json"), "w", encoding="utf-8") as f:
        json.dump({"modes": index_modes}, f, indent=2)

    with open(os.path.join(ROOT, "math", "verification_report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    with open(os.path.join(PUBLIC_DIR, "demo_showcase.json"), "w", encoding="utf-8") as f:
        json.dump({"showcase": showcase}, f, separators=(",", ":"))

    print(f"\nMath build COMPLETE in {time.time()-t0:.1f}s! Showcase rounds exported: {len(showcase)}")


if __name__ == "__main__":
    main()

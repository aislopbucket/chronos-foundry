"""
Chronos Foundry — Deterministic Slot Game Math Engine (Stake Engine compatible).

Grid: 6 columns x 5 rows (scatter-pays: 8+ matching symbols pay anywhere).
Features:
  - Cascading tumbles with exact gravity refills.
  - Tempered Cell Heat multipliers (0 -> marked -> 2x -> 4x -> ... -> 128x).
    Resets per spin in base/furnace_drop; PERSISTS across Free Spins.
    Pre-marked at level 1 in Solar Spins (6+ Scatters or solar_spins mode).
  - Aether Catalyst (C): upgrades all marked cells (+1 heat tier, up to 128x)
    when tumbles pause and explodes to trigger an extra refill cascade.
  - Chronos Multiplier Orbs (M): values 2x..500x. Summed at end of a winning spin.
    In Free Spins, orbs on winning spins also build the persistent Global Bonus Multiplier.
  - Scatter (S) Astral Orrery: 4->10 Ember Spins, 5->12 Ember Spins, 6+->15 Solar Spins.
    Retriggers during Free Spins: 3->+5, 4+->+10 extra spins.
  - Hard Max Win cap: 15,000.00x base play (payoutMultiplier = 1_500_000).
"""

from __future__ import annotations
import random
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

COLS = 6
ROWS = 5
MAX_WIN = 1_500_000  # hundredths of base bet (15,000.00x)
MAX_HEAT = 8         # 0=none, 1=marked, 2=2x, 3=4x, ..., 8=128x

PAY_SYMBOLS = ["H1", "H2", "H3", "H4", "L1", "L2", "L3", "L4", "L5"]
ALL_SYMBOLS = PAY_SYMBOLS + ["S", "M", "C"]

# Payouts in hundredths of base bet (100 = 1.00x)
PAYTABLE: Dict[str, Tuple[int, int, int]] = {
    # (8-9, 10-11, 12+)
    "H1": (500, 1500, 5000),
    "H2": (250, 1000, 2500),
    "H3": (200, 600, 1500),
    "H4": (150, 400, 1200),
    "L1": (100, 250, 1000),
    "L2": (80, 200, 800),
    "L3": (60, 150, 500),
    "L4": (40, 120, 400),
    "L5": (25, 80, 200),
}

ORB_VALUES = [2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 50, 100, 250, 500]


def cell_heat_mult(level: int) -> int:
    if level < 2:
        return 0
    return min(128, 1 << (level - 1))


def payout_for_count(sym: str, count: int) -> int:
    t = PAYTABLE.get(sym)
    if t is None or count < 8:
        return 0
    if count <= 9:
        return t[0]
    if count <= 11:
        return t[1]
    return t[2]


@dataclass
class ProfileConfig:
    """Weighted symbol sampling profile tuned per game state / mode."""
    sym_weights: Dict[str, float]
    orb_prob: float                 # Probability a cell spawns as M (respecting max_orbs)
    max_orbs: int
    orb_value_weights: List[float]  # Aligned with ORB_VALUES
    scatter_prob: float             # Probability a cell spawns as S (capped per board)
    max_scatters: int
    catalyst_prob: float            # Probability a drop includes a C (max 1 on board)
    cluster_bias: float = 0.0       # Slight affinity grouping for punchy cascades (0..0.35)


# Base game symbol weights (tuned for ~28% hit rate, authentic cascades, and 1-in-200 bonus trigger)
BASE_WEIGHTS = {
    "H1": 3.0, "H2": 4.2, "H3": 5.5, "H4": 7.0,
    "L1": 10.5, "L2": 12.5, "L3": 14.5, "L4": 16.5, "L5": 18.5,
}
BONUS_WEIGHTS = {
    "H1": 3.8, "H2": 5.0, "H3": 6.4, "H4": 7.8,
    "L1": 11.0, "L2": 12.8, "L3": 14.6, "L4": 16.4, "L5": 18.0,
}
SOLAR_WEIGHTS = {
    "H1": 4.4, "H2": 5.6, "H3": 7.0, "H4": 8.4,
    "L1": 11.2, "L2": 12.8, "L3": 14.4, "L4": 16.0, "L5": 17.6,
}

ORB_W_BASE =   [36, 26, 16, 10, 5, 3, 2.0, 1.0, 0.7, 0.4, 0.25, 0.08, 0.025, 0.008, 0.003]
ORB_W_DROP =   [28, 22, 16, 12, 8, 5, 3.5, 2.0, 1.4, 0.9, 0.55, 0.20, 0.060, 0.015, 0.005]
ORB_W_BONUS =  [32, 24, 17, 11, 6.5, 4, 2.8, 1.5, 1.0, 0.6, 0.35, 0.12, 0.035, 0.010, 0.004]
ORB_W_SOLAR =  [30, 23, 17, 11, 7, 4.5, 3.0, 1.6, 1.1, 0.7, 0.42, 0.14, 0.045, 0.012, 0.005]

PROFILES = {
    "base": ProfileConfig(
        sym_weights=BASE_WEIGHTS, orb_prob=0.0055, max_orbs=3, orb_value_weights=ORB_W_BASE,
        scatter_prob=0.022, max_scatters=6, catalyst_prob=0.040, cluster_bias=0.00,
    ),
    "ante_forge": ProfileConfig(
        sym_weights=BASE_WEIGHTS, orb_prob=0.0075, max_orbs=3, orb_value_weights=ORB_W_BASE,
        scatter_prob=0.033, max_scatters=6, catalyst_prob=0.055, cluster_bias=0.00,
    ),
    "furnace_drop": ProfileConfig(
        sym_weights=BONUS_WEIGHTS, orb_prob=0.016, max_orbs=4, orb_value_weights=ORB_W_DROP,
        scatter_prob=0.012, max_scatters=4, catalyst_prob=0.0, cluster_bias=0.03,
    ),
    "ember_spins": ProfileConfig(
        sym_weights=BONUS_WEIGHTS, orb_prob=0.009, max_orbs=3, orb_value_weights=ORB_W_BONUS,
        scatter_prob=0.016, max_scatters=5, catalyst_prob=0.055, cluster_bias=0.00,
    ),
    "solar_spins": ProfileConfig(
        sym_weights=SOLAR_WEIGHTS, orb_prob=0.011, max_orbs=3, orb_value_weights=ORB_W_SOLAR,
        scatter_prob=0.015, max_scatters=5, catalyst_prob=0.070, cluster_bias=0.00,
    ),
}

# Mode metadata shared across math & UI specs
MODE_DEFS = [
    {"name": "base", "cost": 1.0, "target_rtp": 0.9630, "label": "Standard Spin"},
    {"name": "ante_forge", "cost": 1.5, "target_rtp": 0.9635, "label": "Overclocked Odds"},
    {"name": "furnace_drop", "cost": 50.0, "target_rtp": 0.9640, "label": "Forged Feature Spin"},
    {"name": "ember_spins", "cost": 100.0, "target_rtp": 0.9645, "label": "Ember Free Spins"},
    {"name": "solar_spins", "cost": 300.0, "target_rtp": 0.9650, "label": "Solar Super Spins"},
]


def _pick_pay_sym(rng: random.Random, weights: Dict[str, float], focus_sym: Optional[str] = None, bias: float = 0.0) -> str:
    if focus_sym and rng.random() < bias:
        return focus_sym
    total = sum(weights.values())
    r = rng.random() * total
    acc = 0.0
    for s in PAY_SYMBOLS:
        acc += weights[s]
        if r <= acc:
            return s
    return PAY_SYMBOLS[-1]


def _pick_orb_val(rng: random.Random, weights: List[float]) -> int:
    return rng.choices(ORB_VALUES, weights=weights, k=1)[0]


def serialize_board(board: List[List[str]], orb_vals: Dict[Tuple[int, int], int]) -> List[List[Any]]:
    """Returns 6x5 JSON-friendly board. Normal symbols are strings; orbs are {'s':'M','v':10}."""
    out = []
    for c in range(COLS):
        col = []
        for r in range(ROWS):
            sym = board[c][r]
            if sym == "M":
                col.append({"s": "M", "v": orb_vals.get((c, r), 2)})
            else:
                col.append(sym)
        out.append(col)
    return out


def copy_heat(heat: List[List[int]]) -> List[List[int]]:
    return [col[:] for col in heat]


def generate_initial_board(
    rng: random.Random,
    profile: ProfileConfig,
    force_scatters: int = 0,
    force_orbs: int = 0,
    force_catalyst: bool = False,
    force_win_cluster: bool = False,
) -> Tuple[List[List[str]], Dict[Tuple[int, int], int]]:
    focus_sym = rng.choices(PAY_SYMBOLS, weights=[profile.sym_weights[s] for s in PAY_SYMBOLS], k=1)[0]
    board: List[List[str]] = [["" for _ in range(ROWS)] for _ in range(COLS)]
    orb_vals: Dict[Tuple[int, int], int] = {}

    cells = [(c, r) for c in range(COLS) for r in range(ROWS)]
    rng.shuffle(cells)

    # Place forced specials cleanly
    sc_placed = 0
    orb_placed = 0
    cat_placed = 0
    idx = 0

    for _ in range(force_scatters):
        c, r = cells[idx]; idx += 1
        board[c][r] = "S"
        sc_placed += 1

    for _ in range(force_orbs):
        c, r = cells[idx]; idx += 1
        board[c][r] = "M"
        orb_vals[(c, r)] = _pick_orb_val(rng, profile.orb_value_weights)
        orb_placed += 1

    if force_catalyst:
        c, r = cells[idx]; idx += 1
        board[c][r] = "C"
        cat_placed = 1

    # Optionally guarantee at least one 8-10 matching cluster for furnace_drop
    if force_win_cluster:
        win_sym = rng.choices(PAY_SYMBOLS, weights=[profile.sym_weights[s] for s in PAY_SYMBOLS], k=1)[0]
        cnt = rng.randint(8, 10)
        for _ in range(cnt):
            if idx < len(cells):
                c, r = cells[idx]; idx += 1
                board[c][r] = win_sym

    # Fill remaining cells
    want_cat_natural = (cat_placed == 0) and (rng.random() < profile.catalyst_prob)
    while idx < len(cells):
        c, r = cells[idx]; idx += 1
        if force_scatters == 0 and sc_placed < profile.max_scatters and rng.random() < profile.scatter_prob:
            board[c][r] = "S"
            sc_placed += 1
        elif orb_placed < profile.max_orbs and rng.random() < profile.orb_prob:
            board[c][r] = "M"
            orb_vals[(c, r)] = _pick_orb_val(rng, profile.orb_value_weights)
            orb_placed += 1
        elif want_cat_natural and cat_placed == 0:
            board[c][r] = "C"
            cat_placed = 1
        else:
            board[c][r] = _pick_pay_sym(rng, profile.sym_weights, focus_sym, profile.cluster_bias)

    return board, orb_vals


def find_clusters(board: List[List[str]]) -> List[Dict[str, Any]]:
    counts: Dict[str, List[List[int]]] = {}
    for c in range(COLS):
        for r in range(ROWS):
            sym = board[c][r]
            if sym in PAYTABLE:
                counts.setdefault(sym, []).append([c, r])
    wins = []
    for sym in PAY_SYMBOLS:
        pos = counts.get(sym)
        if pos and len(pos) >= 8:
            wins.append({"sym": sym, "count": len(pos), "positions": pos, "basePay": payout_for_count(sym, len(pos))})
    return wins


def count_symbol(board: List[List[str]], target: str) -> List[List[int]]:
    return [[c, r] for c in range(COLS) for r in range(ROWS) if board[c][r] == target]


def drop_and_refill(
    rng: random.Random,
    board: List[List[str]],
    orb_vals: Dict[Tuple[int, int], int],
    remove_positions: set[Tuple[int, int]],
    profile: ProfileConfig,
) -> Tuple[List[List[str]], Dict[Tuple[int, int], int], List[List[Any]]]:
    """Removes winning cells, drops survivors downward, spawns fresh symbols above each column."""
    new_board = [["" for _ in range(ROWS)] for _ in range(COLS)]
    new_orbs: Dict[Tuple[int, int], int] = {}
    spawned: List[List[Any]] = [[] for _ in range(COLS)]

    # Count existing specials remaining on board so caps hold
    sc_count = 0
    orb_count = 0
    cat_count = 0
    for c in range(COLS):
        for r in range(ROWS):
            if (c, r) in remove_positions:
                continue
            s = board[c][r]
            if s == "S": sc_count += 1
            elif s == "M": orb_count += 1
            elif s == "C": cat_count += 1

    focus_sym = rng.choices(PAY_SYMBOLS, weights=[profile.sym_weights[s] for s in PAY_SYMBOLS], k=1)[0]

    for c in range(COLS):
        survivors: List[Tuple[str, Optional[int]]] = []
        for r in range(ROWS - 1, -1, -1):
            if (c, r) not in remove_positions:
                s = board[c][r]
                ov = orb_vals.get((c, r)) if s == "M" else None
                survivors.append((s, ov))
        missing = ROWS - len(survivors)
        # Place survivors from bottom up
        write_r = ROWS - 1
        for s, ov in survivors:
            new_board[c][write_r] = s
            if s == "M" and ov is not None:
                new_orbs[(c, write_r)] = ov
            write_r -= 1
        # Spawn new symbols from bottom-most gap upward
        col_new: List[Any] = []
        for r in range(missing - 1, -1, -1):
            if sc_count < profile.max_scatters and rng.random() < profile.scatter_prob * 0.45:
                s = "S"; sc_count += 1
                col_new.insert(0, "S")
            elif orb_count < profile.max_orbs and rng.random() < profile.orb_prob * 0.90:
                s = "M"; orb_count += 1
                ov = _pick_orb_val(rng, profile.orb_value_weights)
                new_orbs[(c, r)] = ov
                col_new.insert(0, {"s": "M", "v": ov})
            elif cat_count == 0 and rng.random() < profile.catalyst_prob * 0.14:
                s = "C"; cat_count = 1
                col_new.insert(0, "C")
            else:
                s = _pick_pay_sym(rng, profile.sym_weights, focus_sym, profile.cluster_bias * 0.85)
                col_new.insert(0, s)
            new_board[c][r] = s
        spawned[c] = col_new

    return new_board, new_orbs, spawned


def simulate_spin(
    rng: random.Random,
    events: List[Dict[str, Any]],
    profile: ProfileConfig,
    heat: List[List[int]],
    is_bonus: bool,
    global_bonus_mult: int,
    running_total: int,
    spin_index: int = 0,
    spins_remaining: int = 0,
    force_scatters: int = 0,
    force_orbs: int = 0,
    force_catalyst: bool = False,
    force_win_cluster: bool = False,
    retrigger_boost: bool = False,
) -> Dict[str, Any]:
    board, orb_vals = generate_initial_board(
        rng, profile,
        force_scatters=force_scatters,
        force_orbs=force_orbs,
        force_catalyst=force_catalyst,
        force_win_cluster=force_win_cluster,
    )

    events.append({
        "type": "reveal",
        "isBonus": is_bonus,
        "spinIndex": spin_index,
        "spinsRemaining": spins_remaining,
        "board": serialize_board(board, orb_vals),
        "heat": copy_heat(heat),
        "globalMult": global_bonus_mult,
        "runningTotal": running_total,
    })

    spin_tumble_win = 0
    tumble_count = 0
    catalyst_fired = False
    peak_heat = max(max(col) for col in heat)
    capped = False

    while tumble_count < 25:
        clusters = find_clusters(board)
        if clusters:
            tumble_count += 1
            step_win = 0
            win_events = []
            remove_set: set[Tuple[int, int]] = set()
            for cl in clusters:
                h_sum = 0
                for c, r in cl["positions"]:
                    h_sum += cell_heat_mult(heat[c][r])
                    remove_set.add((c, r))
                h_mult = h_sum if h_sum > 0 else 1
                cw = cl["basePay"] * h_mult
                step_win += cw
                win_events.append({
                    "sym": cl["sym"],
                    "count": cl["count"],
                    "positions": cl["positions"],
                    "basePay": cl["basePay"],
                    "heatMult": h_mult,
                    "win": cw,
                })

            # Increment heat on every winning position after scoring step
            upgrades = []
            step_inc = 2 if retrigger_boost else 1
            for c, r in sorted(remove_set):
                old_h = heat[c][r]
                new_h = min(MAX_HEAT, old_h + step_inc)
                heat[c][r] = new_h
                if new_h > peak_heat:
                    peak_heat = new_h
                if new_h != old_h:
                    upgrades.append([c, r, new_h])

            spin_tumble_win += step_win
            preview_mult = global_bonus_mult if (is_bonus and global_bonus_mult > 0) else 1
            effective_running = min(MAX_WIN, running_total + spin_tumble_win * preview_mult)

            events.append({
                "type": "winTumble",
                "tumbleIndex": tumble_count,
                "wins": win_events,
                "stepWin": step_win,
                "spinTumbleWin": spin_tumble_win,
                "heatUpgrades": upgrades,
                "heat": copy_heat(heat),
                "runningTotal": effective_running,
            })

            board, orb_vals, spawned = drop_and_refill(rng, board, orb_vals, remove_set, profile)
            events.append({
                "type": "refill",
                "spawned": spawned,
                "board": serialize_board(board, orb_vals),
            })

            if effective_running >= MAX_WIN:
                capped = True
                break
            continue

        # No cluster wins right now — check if Aether Catalyst can ignite marked cells!
        cat_pos = count_symbol(board, "C")
        has_marked = any(heat[c][r] >= 1 for c in range(COLS) for r in range(ROWS))
        if cat_pos and has_marked and not catalyst_fired:
            catalyst_fired = True
            upgrades = []
            for c in range(COLS):
                for r in range(ROWS):
                    if heat[c][r] >= 1 and heat[c][r] < MAX_HEAT:
                        heat[c][r] += 1
                        if heat[c][r] > peak_heat:
                            peak_heat = heat[c][r]
                        upgrades.append([c, r, heat[c][r]])
            events.append({
                "type": "catalyst",
                "positions": cat_pos,
                "heatUpgrades": upgrades,
                "heat": copy_heat(heat),
            })
            remove_set = {(c, r) for c, r in cat_pos}
            board, orb_vals, spawned = drop_and_refill(rng, board, orb_vals, remove_set, profile)
            events.append({
                "type": "refill",
                "spawned": spawned,
                "board": serialize_board(board, orb_vals),
            })
            tumble_count += 1
            continue

        break

    # Apply Chronos Multiplier Orbs at end of winning spin
    orbs_on_board = count_symbol(board, "M")
    orb_sum = sum(orb_vals.get((c, r), 2) for c, r in orbs_on_board)
    final_mult = 1
    spin_win = spin_tumble_win
    if spin_tumble_win > 0:
        if is_bonus:
            if orb_sum > 0:
                global_bonus_mult += orb_sum
                events.append({
                    "type": "orbApply",
                    "orbs": [{"pos": [c, r], "val": orb_vals.get((c, r), 2)} for c, r in orbs_on_board],
                    "orbSum": orb_sum,
                    "globalMult": global_bonus_mult,
                    "isBonus": True,
                    "spinTumbleWin": spin_tumble_win,
                    "spinWin": min(MAX_WIN - running_total, spin_tumble_win * global_bonus_mult),
                })
            final_mult = max(1, global_bonus_mult)
            spin_win = spin_tumble_win * final_mult
        else:
            if orb_sum > 0:
                final_mult = orb_sum
                spin_win = spin_tumble_win * final_mult
                events.append({
                    "type": "orbApply",
                    "orbs": [{"pos": [c, r], "val": orb_vals.get((c, r), 2)} for c, r in orbs_on_board],
                    "orbSum": orb_sum,
                    "globalMult": final_mult,
                    "isBonus": False,
                    "spinTumbleWin": spin_tumble_win,
                    "spinWin": min(MAX_WIN - running_total, spin_win),
                })

    if running_total + spin_win >= MAX_WIN:
        spin_win = MAX_WIN - running_total
        capped = True

    new_running = running_total + spin_win
    scatter_pos = count_symbol(board, "S")

    events.append({
        "type": "spinEnd",
        "spinTumbleWin": spin_tumble_win,
        "spinMult": final_mult,
        "spinWin": spin_win,
        "runningTotal": new_running,
        "scatters": scatter_pos,
        "peakHeat": peak_heat,
        "tumbles": tumble_count,
    })

    return {
        "spinWin": spin_win,
        "runningTotal": new_running,
        "scatters": len(scatter_pos),
        "scatterPos": scatter_pos,
        "globalMult": global_bonus_mult,
        "peakHeat": peak_heat,
        "capped": capped,
        "tumbles": tumble_count,
        "catalystFired": catalyst_fired,
        "orbSum": orb_sum,
    }


def simulate_round(mode: str, round_id: int, rng: random.Random) -> Dict[str, Any]:
    events: List[Dict[str, Any]] = []
    running_total = 0
    base_win = 0
    free_win = 0
    peak_heat = 0
    triggered_tier = None
    best_single_spin = 0
    total_spins = 0
    retriggers = 0
    global_mult = 0
    capped = False

    if mode in ("base", "ante_forge"):
        prof = PROFILES[mode]
        heat = [[0] * ROWS for _ in range(COLS)]
        res = simulate_spin(rng, events, prof, heat, is_bonus=False, global_bonus_mult=0, running_total=0)
        base_win = res["spinWin"]
        running_total = res["runningTotal"]
        peak_heat = max(peak_heat, res["peakHeat"])
        best_single_spin = max(best_single_spin, res["spinWin"])
        capped = res["capped"]
        total_spins = 1

        if not capped and res["scatters"] >= 4:
            if res["scatters"] >= 6:
                triggered_tier = "solar"
                awarded = 15
            elif res["scatters"] == 5:
                triggered_tier = "ember"
                awarded = 12
            else:
                triggered_tier = "ember"
                awarded = 10
            events.append({
                "type": "bonusTrigger",
                "tier": triggered_tier,
                "scatters": res["scatters"],
                "scatterPos": res["scatterPos"],
                "spinsAwarded": awarded,
            })

    elif mode == "furnace_drop":
        prof = PROFILES["furnace_drop"]
        heat = [[1] * ROWS for _ in range(COLS)]  # Pre-marked grid for explosive furnace drop!
        res = simulate_spin(
            rng, events, prof, heat, is_bonus=False, global_bonus_mult=0, running_total=0,
            force_orbs=2, force_catalyst=True, force_win_cluster=True,
        )
        base_win = res["spinWin"]
        running_total = res["runningTotal"]
        peak_heat = max(peak_heat, res["peakHeat"])
        best_single_spin = max(best_single_spin, res["spinWin"])
        capped = res["capped"]
        total_spins = 1

    elif mode == "ember_spins":
        prof = PROFILES["base"]
        sc_n = 5 if rng.random() < 0.22 else 4
        awarded = 12 if sc_n == 5 else 10
        heat = [[0] * ROWS for _ in range(COLS)]
        res = simulate_spin(
            rng, events, prof, heat, is_bonus=False, global_bonus_mult=0, running_total=0,
            force_scatters=sc_n,
        )
        base_win = res["spinWin"]
        running_total = res["runningTotal"]
        best_single_spin = max(best_single_spin, res["spinWin"])
        capped = res["capped"]
        triggered_tier = "ember"
        if not capped:
            events.append({
                "type": "bonusTrigger",
                "tier": "ember",
                "scatters": sc_n,
                "scatterPos": res["scatterPos"],
                "spinsAwarded": awarded,
            })

    elif mode == "solar_spins":
        prof = PROFILES["base"]
        sc_n = 6
        awarded = 15
        heat = [[0] * ROWS for _ in range(COLS)]
        res = simulate_spin(
            rng, events, prof, heat, is_bonus=False, global_bonus_mult=0, running_total=0,
            force_scatters=sc_n,
        )
        base_win = res["spinWin"]
        running_total = res["runningTotal"]
        best_single_spin = max(best_single_spin, res["spinWin"])
        capped = res["capped"]
        triggered_tier = "solar"
        if not capped:
            events.append({
                "type": "bonusTrigger",
                "tier": "solar",
                "scatters": sc_n,
                "scatterPos": res["scatterPos"],
                "spinsAwarded": awarded,
            })

    # Play out Free Spins bonus round if triggered!
    if triggered_tier and not capped:
        is_solar = (triggered_tier == "solar")
        b_prof = PROFILES["solar_spins" if is_solar else "ember_spins"]
        # Solar Spins starts with ALL 30 cells pre-marked (heat=1)!
        b_heat = [[1 if is_solar else 0] * ROWS for _ in range(COLS)]
        spins_left = awarded
        spin_idx = 0
        retriggered_boost = False
        bonus_start_total = running_total

        events.append({
            "type": "bonusEnter",
            "tier": triggered_tier,
            "spinsAwarded": spins_left,
            "preMarked": is_solar,
            "heat": copy_heat(b_heat),
        })

        while spins_left > 0 and not capped and spin_idx < 60:
            spin_idx += 1
            spins_left -= 1
            total_spins += 1
            s_res = simulate_spin(
                rng, events, b_prof, b_heat, is_bonus=True,
                global_bonus_mult=global_mult, running_total=running_total,
                spin_index=spin_idx, spins_remaining=spins_left,
                retrigger_boost=(is_solar and retriggered_boost),
            )
            global_mult = s_res["globalMult"]
            running_total = s_res["runningTotal"]
            peak_heat = max(peak_heat, s_res["peakHeat"])
            best_single_spin = max(best_single_spin, s_res["spinWin"])
            capped = s_res["capped"]

            if not capped and s_res["scatters"] >= 3:
                extra = 10 if s_res["scatters"] >= 4 else 5
                spins_left += extra
                retriggers += 1
                retriggered_boost = True
                events.append({
                    "type": "retrigger",
                    "scatters": s_res["scatters"],
                    "scatterPos": s_res["scatterPos"],
                    "extraSpins": extra,
                    "spinsRemaining": spins_left,
                    "boostHeat": is_solar,
                })

        free_win = running_total - bonus_start_total
        events.append({
            "type": "bonusEnd",
            "tier": triggered_tier,
            "bonusWin": free_win,
            "totalWin": running_total,
            "spinsPlayed": spin_idx,
            "globalMult": global_mult,
            "peakHeat": peak_heat,
            "bestSingleSpin": best_single_spin,
            "retriggers": retriggers,
        })

    if capped:
        events.append({
            "type": "maxWinCap",
            "payoutMultiplier": MAX_WIN,
        })

    events.append({
        "type": "roundEnd",
        "payoutMultiplier": running_total,
        "baseWin": base_win,
        "freeWin": free_win,
        "triggeredTier": triggered_tier,
    })

    return {
        "id": round_id,
        "events": events,
        "payoutMultiplier": int(running_total),
        "criteria": (
            "max_win" if capped else
            f"bonus_{triggered_tier}" if triggered_tier else
            "big_win" if running_total >= 5000 else
            "win" if running_total > 0 else
            "zero"
        ),
        "baseGameWins": int(base_win),
        "freeGameWins": int(free_win),
        "meta": {
            "peakHeat": peak_heat,
            "globalMult": global_mult,
            "spins": total_spins,
            "bestSpin": best_single_spin,
            "retriggers": retriggers,
        },
    }

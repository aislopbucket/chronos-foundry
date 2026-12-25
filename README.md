# Chronos Foundry — Clockwork Alchemy

Original 6×5 scatter-pays cascading slot machine engineered for **Stake Engine** (`stake-engine.com`).

## Core Features
- **6×5 Scatter-Pays Grid** — 8+ identical symbols win anywhere, triggering cascading tumbles until no new clusters form.
- **Tempered Cell Heat Multipliers** — Winning cells ignite and step up through `Marked → 2× → 4× → 8× → 16× → 32× → 64× → 128×`. Active multipliers under a winning cluster add together. Heat resets per spin in base play, **persists across Free Spins**, and starts **all 30 cells pre-marked** in Solar Spins.
- **Chronos Multiplier Orbs (`2×`–`500×`)** — At the end of a winning cascade sequence, orbs fire into the Multiplier Crucible and sum together. In Free Spins, orbs on winning spins also add to the persistent **Global Bonus Multiplier**.
- **Aether Catalyst Core** — Fires a radial shockwave when tumbles pause, upgrading **all marked cells by +1 heat tier** (up to `128×`) and exploding to drop an extra refill cascade.
- **3-Tier Free Spins & Retriggers** — 4 Scatters = 10 Ember Spins, 5 Scatters = 12 Ember Spins, 6+ Scatters = 15 Solar Spins. Retrigger during Free Spins: 3 Scatters = `+5`, 4+ Scatters = `+10` (plus double heat upgrades on retriggered Solar Spins!).
- **15,000× Hard Max Win Cap** — Stateless per-round RNG with no jackpots, gamble ladders, or carry-over state.

## Verified Stake Engine Math Package (`math/publish_files/`)

| Mode ID | Cost | Target / Verified RTP | Rounds | Hit Rate | Bonus Rate | Max Win | Max Line |
|---|---:|---:|---:|---:|---:|---:|---:|
| `base` | `1.0×` | `96.3000%` | 18,000 | 36.83% | 1 in 193.5 | 15,000× | 24.2 KB |
| `ante_forge` | `1.5×` | `96.3500%` | 12,000 | 32.83% | 1 in 44.9 | 15,000× | 25.7 KB |
| `furnace_drop` | `50.0×` | `96.4000%` | 3,500 | 100.0% | — | 4,845× | 6.1 KB |
| `ember_spins` | `100.0×` | `96.4500%` | 2,200 | 97.24% | 97.96%* | 15,000× | 28.2 KB |
| `solar_spins` | `300.0×` | `96.5000%` | 1,800 | 88.10% | 86.72%* | 15,000× | 30.9 KB |

*\*Remaining rounds hit the 15,000× max-win cap directly on the triggering spin before entering Free Spins.*

> **Note before live publishing:** For maximum real-money feel in `ember_spins` and `solar_spins`, consider re-tuning `math/engine.py` raw EV (lowering base payout weights or capping per-cluster heat sum) so exponential tilting puts less weight on low/0× bonus outcomes.

All 5 modes passed `math/verify_math.py`:
- `index.json` schema, case-insensitive unique social-safe names, `cost >= 1.0`
- Exact uint64 `lookUpTable_*_0.csv` format (no headers/spaces/decimals)
- Exact positional SHA-256 `payoutMultiplier` hash match against `.jsonl.zst` books
- Every mode strictly within `[96.0%, 96.7%]` RTP and `< 1 MiB` per round

## Directory Structure
- `dist/` — Production static frontend bundle (`index.html`, `./assets/`, local `.woff2` fonts, `demo_showcase.json`). Zero external network requests.
- `math/publish_files/` — Ready-to-upload Stake Engine math files (`index.json`, `books_*.jsonl.zst`, `lookUpTable_*_0.csv`).
- `math/` — `engine.py`, `build_math.py`, `verify_math.py`, `verification_report.json`.
- `media/` — `tile_3x4.png` (900×1200) and `cover_16x9.png` (1920×1080) for Studio submission.
- `scripts/build_assets.py` — Asset optimizer, border BFS alpha matting, supersampled PBR sprite renderer, and media composer.
- `src/` — TypeScript + 60fps HTML5 Canvas engine, Web Audio synthesizer, Stake Engine RGS API client, social-mode localization, and antique-brass responsive UI.

## Commands
```bash
npm run dev          # Local dev server (standalone demo simulator)
npm run build        # TypeScript check + production dist/ build
npm run preview      # Serve built dist/ locally on port 4173
npm run math:build   # Re-simulate & optimize math/publish_files/
npm run math:verify  # Run Stake Engine publishing verification checks
```

## Stake Engine Studio Upload Checklist
1. Create a game in **Engine Studio** and upload `math/publish_files/*`.
2. Upload the contents of `dist/` as the frontend build.
3. Upload `media/tile_3x4.png` as the **3:4 cover tile** and `media/cover_16x9.png` as the **16:9 cover image**.
4. Test inside Studio’s play modal across:
   - Real currencies (`USD`, `EUR`, `CAD`, `MXN`, `JPY`, `USDT`, `BTC`) and `$0.01`/`$0.02`/`$0.05` bet levels
   - **Social Mode** (`?social=true` with `XSC`/`XGC`, confirming zero `$` prefixes and zero restricted terms)
   - Invalid `rgs_url` error screen
   - Mobile portrait, **Popout S**, and **Popout L** views
   - Replay viewer & autoplay/feature confirmation dialogs
5. Submit for Engine pass/fail review.

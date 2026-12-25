import {
  Board,
  cellHeatMult,
  CellValue,
  COLS,
  GameEvent,
  HeatGrid,
  isOrb,
  MAX_HEAT,
  MAX_WIN,
  ModeName,
  ORB_VALUES,
  PAY_SYMBOLS,
  PAYTABLE,
  PaySymbol,
  ROWS,
  WinClusterEvent,
} from '../types/game';

interface Profile {
  symWeights: Record<PaySymbol, number>;
  orbProb: number;
  maxOrbs: number;
  orbValWeights: number[];
  scatterProb: number;
  maxScatters: number;
  catalystProb: number;
  clusterBias: number;
}

const BASE_W: Record<PaySymbol, number> = {
  H1: 3.0, H2: 4.2, H3: 5.5, H4: 7.0,
  L1: 10.5, L2: 12.5, L3: 14.5, L4: 16.5, L5: 18.5,
};
const BONUS_W: Record<PaySymbol, number> = {
  H1: 3.8, H2: 5.0, H3: 6.4, H4: 7.8,
  L1: 11.0, L2: 12.8, L3: 14.6, L4: 16.4, L5: 18.0,
};
const SOLAR_W: Record<PaySymbol, number> = {
  H1: 4.4, H2: 5.6, H3: 7.0, H4: 8.4,
  L1: 11.2, L2: 12.8, L3: 14.4, L4: 16.0, L5: 17.6,
};

const ORB_BASE =  [36, 26, 16, 10, 5, 3, 2.0, 1.0, 0.7, 0.4, 0.25, 0.08, 0.025, 0.008, 0.003];
const ORB_DROP =  [28, 22, 16, 12, 8, 5, 3.5, 2.0, 1.4, 0.9, 0.55, 0.20, 0.060, 0.015, 0.005];
const ORB_BONUS = [32, 24, 17, 11, 6.5, 4, 2.8, 1.5, 1.0, 0.6, 0.35, 0.12, 0.035, 0.010, 0.004];
const ORB_SOLAR = [30, 23, 17, 11, 7, 4.5, 3.0, 1.6, 1.1, 0.7, 0.42, 0.14, 0.045, 0.012, 0.005];

const PROFILES: Record<ModeName, Profile> = {
  base: { symWeights: BASE_W, orbProb: 0.0055, maxOrbs: 3, orbValWeights: ORB_BASE, scatterProb: 0.022, maxScatters: 6, catalystProb: 0.04, clusterBias: 0.0 },
  ante_forge: { symWeights: BASE_W, orbProb: 0.0075, maxOrbs: 3, orbValWeights: ORB_BASE, scatterProb: 0.033, maxScatters: 6, catalystProb: 0.055, clusterBias: 0.0 },
  furnace_drop: { symWeights: BONUS_W, orbProb: 0.016, maxOrbs: 4, orbValWeights: ORB_DROP, scatterProb: 0.012, maxScatters: 4, catalystProb: 0.0, clusterBias: 0.03 },
  ember_spins: { symWeights: BONUS_W, orbProb: 0.009, maxOrbs: 3, orbValWeights: ORB_BONUS, scatterProb: 0.016, maxScatters: 5, catalystProb: 0.055, clusterBias: 0.0 },
  solar_spins: { symWeights: SOLAR_W, orbProb: 0.011, maxOrbs: 3, orbValWeights: ORB_SOLAR, scatterProb: 0.015, maxScatters: 5, catalystProb: 0.07, clusterBias: 0.0 },
};

function csprng(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 4294967296;
}

function pickWeighted<T>(items: T[], weights: number[]): T {
  let total = 0;
  for (const w of weights) total += w;
  let r = csprng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}

function pickPaySym(prof: Profile, focus?: PaySymbol): PaySymbol {
  if (focus && csprng() < prof.clusterBias) return focus;
  return pickWeighted(PAY_SYMBOLS, PAY_SYMBOLS.map((s) => prof.symWeights[s]));
}

function emptyHeat(val = 0): HeatGrid {
  return Array.from({ length: COLS }, () => Array(ROWS).fill(val));
}

function cloneHeat(h: HeatGrid): HeatGrid {
  return h.map((c) => [...c]);
}

function cloneBoard(b: Board): Board {
  return b.map((col) => col.map((cell) => (isOrb(cell) ? { s: 'M', v: cell.v } : cell)));
}

function genBoard(
  prof: Profile,
  forceScatters = 0,
  forceOrbs = 0,
  forceCatalyst = false,
  forceWinCluster = false,
): Board {
  const focus = pickPaySym(prof);
  const board: Board = Array.from({ length: COLS }, () => Array(ROWS).fill('L5'));
  const cells: [number, number][] = [];
  for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) cells.push([c, r]);
  // Fisher-Yates shuffle
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(csprng() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  let idx = 0;
  let sc = 0;
  let orb = 0;
  let cat = 0;
  for (let i = 0; i < forceScatters && idx < cells.length; i++, idx++) {
    const [c, r] = cells[idx];
    board[c][r] = 'S';
    sc++;
  }
  for (let i = 0; i < forceOrbs && idx < cells.length; i++, idx++) {
    const [c, r] = cells[idx];
    board[c][r] = { s: 'M', v: pickWeighted(ORB_VALUES, prof.orbValWeights) };
    orb++;
  }
  if (forceCatalyst && idx < cells.length) {
    const [c, r] = cells[idx++];
    board[c][r] = 'C';
    cat = 1;
  }
  if (forceWinCluster) {
    const ws = pickPaySym(prof);
    const cnt = 8 + Math.floor(csprng() * 3);
    for (let i = 0; i < cnt && idx < cells.length; i++, idx++) {
      const [c, r] = cells[idx];
      board[c][r] = ws;
    }
  }
  const wantCat = cat === 0 && csprng() < prof.catalystProb;
  while (idx < cells.length) {
    const [c, r] = cells[idx++];
    if (forceScatters === 0 && sc < prof.maxScatters && csprng() < prof.scatterProb) {
      board[c][r] = 'S'; sc++;
    } else if (orb < prof.maxOrbs && csprng() < prof.orbProb) {
      board[c][r] = { s: 'M', v: pickWeighted(ORB_VALUES, prof.orbValWeights) }; orb++;
    } else if (wantCat && cat === 0) {
      board[c][r] = 'C'; cat = 1;
    } else {
      board[c][r] = pickPaySym(prof, focus);
    }
  }
  return board;
}

function findClusters(board: Board): WinClusterEvent[] {
  const buckets = new Map<PaySymbol, [number, number][]>();
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS; r++) {
      const cell = board[c][r];
      if (typeof cell === 'string' && cell in PAYTABLE) {
        const s = cell as PaySymbol;
        const list = buckets.get(s) ?? [];
        list.push([c, r]);
        buckets.set(s, list);
      }
    }
  }
  const wins: WinClusterEvent[] = [];
  for (const s of PAY_SYMBOLS) {
    const pos = buckets.get(s);
    if (pos && pos.length >= 8) {
      const t = PAYTABLE[s];
      const basePay = pos.length <= 9 ? t[0] : pos.length <= 11 ? t[1] : t[2];
      wins.push({ sym: s, count: pos.length, positions: pos, basePay, heatMult: 1, win: basePay });
    }
  }
  return wins;
}

function countPositions(board: Board, target: 'S' | 'M' | 'C'): [number, number][] {
  const out: [number, number][] = [];
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS; r++) {
      const cell = board[c][r];
      if (target === 'M' ? isOrb(cell) : cell === target) out.push([c, r]);
    }
  }
  return out;
}

function dropAndRefill(board: Board, remove: Set<string>, prof: Profile): { board: Board; spawned: CellValue[][] } {
  const nb: Board = Array.from({ length: COLS }, () => Array(ROWS).fill('L5'));
  const spawned: CellValue[][] = Array.from({ length: COLS }, () => []);
  let sc = 0; let orb = 0; let cat = 0;
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS; r++) {
      if (remove.has(`${c},${r}`)) continue;
      const cell = board[c][r];
      if (cell === 'S') sc++;
      else if (isOrb(cell)) orb++;
      else if (cell === 'C') cat++;
    }
  }
  const focus = pickPaySym(prof);
  for (let c = 0; c < COLS; c++) {
    const survivors: CellValue[] = [];
    for (let r = ROWS - 1; r >= 0; r--) {
      if (!remove.has(`${c},${r}`)) survivors.push(board[c][r]);
    }
    const missing = ROWS - survivors.length;
    let wr = ROWS - 1;
    for (const s of survivors) nb[c][wr--] = isOrb(s) ? { s: 'M', v: s.v } : s;
    const colNew: CellValue[] = [];
    for (let r = missing - 1; r >= 0; r--) {
      let cell: CellValue;
      if (sc < prof.maxScatters && csprng() < prof.scatterProb * 0.45) {
        cell = 'S'; sc++;
      } else if (orb < prof.maxOrbs && csprng() < prof.orbProb * 0.9) {
        cell = { s: 'M', v: pickWeighted(ORB_VALUES, prof.orbValWeights) }; orb++;
      } else if (cat === 0 && csprng() < prof.catalystProb * 0.14) {
        cell = 'C'; cat = 1;
      } else {
        cell = pickPaySym(prof, focus);
      }
      nb[c][r] = cell;
      colNew.unshift(cell);
    }
    spawned[c] = colNew;
  }
  return { board: nb, spawned };
}

function simSpin(
  events: GameEvent[],
  prof: Profile,
  heat: HeatGrid,
  isBonus: boolean,
  globalMult: number,
  runningTotal: number,
  spinIndex = 0,
  spinsRemaining = 0,
  forceScatters = 0,
  forceOrbs = 0,
  forceCatalyst = false,
  forceWinCluster = false,
  retriggerBoost = false,
) {
  let board = genBoard(prof, forceScatters, forceOrbs, forceCatalyst, forceWinCluster);
  events.push({
    type: 'reveal',
    isBonus,
    spinIndex,
    spinsRemaining,
    board: cloneBoard(board),
    heat: cloneHeat(heat),
    globalMult,
    runningTotal,
  });

  let spinTumbleWin = 0;
  let tumbles = 0;
  let catalystFired = false;
  let peakHeat = 0;
  for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) peakHeat = Math.max(peakHeat, heat[c][r]);
  let capped = false;

  while (tumbles < 25) {
    const clusters = findClusters(board);
    if (clusters.length > 0) {
      tumbles++;
      let stepWin = 0;
      const remove = new Set<string>();
      for (const cl of clusters) {
        let hs = 0;
        for (const [c, r] of cl.positions) {
          hs += cellHeatMult(heat[c][r]);
          remove.add(`${c},${r}`);
        }
        const hm = hs > 0 ? hs : 1;
        cl.heatMult = hm;
        cl.win = cl.basePay * hm;
        stepWin += cl.win;
      }
      const upgrades: [number, number, number][] = [];
      const inc = retriggerBoost ? 2 : 1;
      for (const key of remove) {
        const [cs, rs] = key.split(',').map(Number);
        const oldH = heat[cs][rs];
        const newH = Math.min(MAX_HEAT, oldH + inc);
        heat[cs][rs] = newH;
        if (newH > peakHeat) peakHeat = newH;
        if (newH !== oldH) upgrades.push([cs, rs, newH]);
      }
      spinTumbleWin += stepWin;
      const previewMult = isBonus && globalMult > 0 ? globalMult : 1;
      const effRunning = Math.min(MAX_WIN, runningTotal + spinTumbleWin * previewMult);
      events.push({
        type: 'winTumble',
        tumbleIndex: tumbles,
        wins: clusters,
        stepWin,
        spinTumbleWin,
        heatUpgrades: upgrades,
        heat: cloneHeat(heat),
        runningTotal: effRunning,
      });
      const res = dropAndRefill(board, remove, prof);
      board = res.board;
      events.push({ type: 'refill', spawned: res.spawned, board: cloneBoard(board) });
      if (effRunning >= MAX_WIN) {
        capped = true;
        break;
      }
      continue;
    }

    const catPos = countPositions(board, 'C');
    const hasMarked = heat.some((col) => col.some((v) => v >= 1));
    if (catPos.length > 0 && hasMarked && !catalystFired) {
      catalystFired = true;
      const upgrades: [number, number, number][] = [];
      for (let c = 0; c < COLS; c++) {
        for (let r = 0; r < ROWS; r++) {
          if (heat[c][r] >= 1 && heat[c][r] < MAX_HEAT) {
            heat[c][r]++;
            peakHeat = Math.max(peakHeat, heat[c][r]);
            upgrades.push([c, r, heat[c][r]]);
          }
        }
      }
      events.push({ type: 'catalyst', positions: catPos, heatUpgrades: upgrades, heat: cloneHeat(heat) });
      const rem = new Set(catPos.map(([c, r]) => `${c},${r}`));
      const res = dropAndRefill(board, rem, prof);
      board = res.board;
      events.push({ type: 'refill', spawned: res.spawned, board: cloneBoard(board) });
      tumbles++;
      continue;
    }
    break;
  }

  const orbPos = countPositions(board, 'M');
  let orbSum = 0;
  const orbList = orbPos.map(([c, r]) => {
    const cell = board[c][r];
    const v = isOrb(cell) ? cell.v : 2;
    orbSum += v;
    return { pos: [c, r] as [number, number], val: v };
  });

  let finalMult = 1;
  let spinWin = spinTumbleWin;
  if (spinTumbleWin > 0) {
    if (isBonus) {
      if (orbSum > 0) {
        globalMult += orbSum;
        events.push({
          type: 'orbApply',
          orbs: orbList,
          orbSum,
          globalMult,
          isBonus: true,
          spinTumbleWin,
          spinWin: Math.min(MAX_WIN - runningTotal, spinTumbleWin * globalMult),
        });
      }
      finalMult = Math.max(1, globalMult);
      spinWin = spinTumbleWin * finalMult;
    } else if (orbSum > 0) {
      finalMult = orbSum;
      spinWin = spinTumbleWin * finalMult;
      events.push({
        type: 'orbApply',
        orbs: orbList,
        orbSum,
        globalMult: finalMult,
        isBonus: false,
        spinTumbleWin,
        spinWin: Math.min(MAX_WIN - runningTotal, spinWin),
      });
    }
  }

  if (runningTotal + spinWin >= MAX_WIN) {
    spinWin = MAX_WIN - runningTotal;
    capped = true;
  }
  const newRunning = runningTotal + spinWin;
  const scatterPos = countPositions(board, 'S');
  events.push({
    type: 'spinEnd',
    spinTumbleWin,
    spinMult: finalMult,
    spinWin,
    runningTotal: newRunning,
    scatters: scatterPos,
    peakHeat,
    tumbles,
  });

  return { spinWin, runningTotal: newRunning, scatterPos, globalMult, peakHeat, capped };
}

export function simulateLocalRound(mode: ModeName, id: number): { id: number; payoutMultiplier: number; events: GameEvent[] } {
  const events: GameEvent[] = [];
  let runningTotal = 0;
  let baseWin = 0;
  let freeWin = 0;
  let peakHeat = 0;
  let bestSpin = 0;
  let globalMult = 0;
  let triggeredTier: 'ember' | 'solar' | null = null;
  let awarded = 0;
  let capped = false;

  if (mode === 'base' || mode === 'ante_forge') {
    const r = simSpin(events, PROFILES[mode], emptyHeat(0), false, 0, 0);
    baseWin = r.spinWin;
    runningTotal = r.runningTotal;
    peakHeat = Math.max(peakHeat, r.peakHeat);
    bestSpin = Math.max(bestSpin, r.spinWin);
    capped = r.capped;
    if (!capped && r.scatterPos.length >= 4) {
      triggeredTier = r.scatterPos.length >= 6 ? 'solar' : 'ember';
      awarded = r.scatterPos.length >= 6 ? 15 : r.scatterPos.length === 5 ? 12 : 10;
      events.push({ type: 'bonusTrigger', tier: triggeredTier, scatters: r.scatterPos.length, scatterPos: r.scatterPos, spinsAwarded: awarded });
    }
  } else if (mode === 'furnace_drop') {
    const r = simSpin(events, PROFILES.furnace_drop, emptyHeat(1), false, 0, 0, 0, 0, 0, 2, true, true);
    baseWin = r.spinWin;
    runningTotal = r.runningTotal;
    peakHeat = r.peakHeat;
    bestSpin = r.spinWin;
    capped = r.capped;
  } else if (mode === 'ember_spins') {
    const scN = csprng() < 0.22 ? 5 : 4;
    awarded = scN === 5 ? 12 : 10;
    const r = simSpin(events, PROFILES.base, emptyHeat(0), false, 0, 0, 0, 0, scN);
    baseWin = r.spinWin;
    runningTotal = r.runningTotal;
    bestSpin = r.spinWin;
    capped = r.capped;
    triggeredTier = 'ember';
    if (!capped) events.push({ type: 'bonusTrigger', tier: 'ember', scatters: scN, scatterPos: r.scatterPos, spinsAwarded: awarded });
  } else if (mode === 'solar_spins') {
    awarded = 15;
    const r = simSpin(events, PROFILES.base, emptyHeat(0), false, 0, 0, 0, 0, 6);
    baseWin = r.spinWin;
    runningTotal = r.runningTotal;
    bestSpin = r.spinWin;
    capped = r.capped;
    triggeredTier = 'solar';
    if (!capped) events.push({ type: 'bonusTrigger', tier: 'solar', scatters: 6, scatterPos: r.scatterPos, spinsAwarded: awarded });
  }

  if (triggeredTier && !capped) {
    const isSolar = triggeredTier === 'solar';
    const bProf = isSolar ? PROFILES.solar_spins : PROFILES.ember_spins;
    const bHeat = emptyHeat(isSolar ? 1 : 0);
    let left = awarded;
    let idx = 0;
    let retriggers = 0;
    let retrigBoost = false;
    const startTotal = runningTotal;
    events.push({ type: 'bonusEnter', tier: triggeredTier, spinsAwarded: left, preMarked: isSolar, heat: cloneHeat(bHeat) });

    while (left > 0 && !capped && idx < 60) {
      idx++;
      left--;
      const r = simSpin(events, bProf, bHeat, true, globalMult, runningTotal, idx, left, 0, 0, false, false, isSolar && retrigBoost);
      globalMult = r.globalMult;
      runningTotal = r.runningTotal;
      peakHeat = Math.max(peakHeat, r.peakHeat);
      bestSpin = Math.max(bestSpin, r.spinWin);
      capped = r.capped;
      if (!capped && r.scatterPos.length >= 3) {
        const extra = r.scatterPos.length >= 4 ? 10 : 5;
        left += extra;
        retriggers++;
        retrigBoost = true;
        events.push({ type: 'retrigger', scatters: r.scatterPos.length, scatterPos: r.scatterPos, extraSpins: extra, spinsRemaining: left, boostHeat: isSolar });
      }
    }
    freeWin = runningTotal - startTotal;
    events.push({
      type: 'bonusEnd',
      tier: triggeredTier,
      bonusWin: freeWin,
      totalWin: runningTotal,
      spinsPlayed: idx,
      globalMult,
      peakHeat,
      bestSingleSpin: bestSpin,
      retriggers,
    });
  }

  if (capped) events.push({ type: 'maxWinCap', payoutMultiplier: MAX_WIN });
  events.push({ type: 'roundEnd', payoutMultiplier: runningTotal, baseWin, freeWin, triggeredTier });
  return { id, payoutMultiplier: Math.round(runningTotal), events };
}

export function createIdlePreviewBoard(): Board {
  return [
    ['H1', 'L4', 'H3', 'L1', 'L5'],
    ['L2', 'H2', { s: 'M', v: 25 }, 'L3', 'H4'],
    ['H4', 'L5', 'S', 'H1', 'L2'],
    ['L3', 'C', 'H1', 'L4', 'S'],
    ['L1', 'H3', 'L2', 'H2', 'L5'],
    ['S', 'L4', 'H4', { s: 'M', v: 10 }, 'L1'],
  ];
}

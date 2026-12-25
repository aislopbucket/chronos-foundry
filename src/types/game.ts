export const COLS = 6;
export const ROWS = 5;
export const MAX_WIN = 1_500_000; // hundredths of base play (15,000.00x)
export const MAX_HEAT = 8;        // 0=none, 1=marked, 2=2x .. 8=128x
export const API_AMOUNT_MULTIPLIER = 1_000_000;

export type PaySymbol = 'H1' | 'H2' | 'H3' | 'H4' | 'L1' | 'L2' | 'L3' | 'L4' | 'L5';
export type SymbolCode = PaySymbol | 'S' | 'M' | 'C';

export interface OrbCell {
  s: 'M';
  v: number;
}

export type CellValue = SymbolCode | OrbCell;
export type Board = CellValue[][];
export type HeatGrid = number[][];

export const PAY_SYMBOLS: PaySymbol[] = ['H1', 'H2', 'H3', 'H4', 'L1', 'L2', 'L3', 'L4', 'L5'];

export const PAYTABLE: Record<PaySymbol, [number, number, number]> = {
  // [8-9, 10-11, 12+] in hundredths of base play (100 = 1.00x)
  H1: [500, 1500, 5000],
  H2: [250, 1000, 2500],
  H3: [200, 600, 1500],
  H4: [150, 400, 1200],
  L1: [100, 250, 1000],
  L2: [80, 200, 800],
  L3: [60, 150, 500],
  L4: [40, 120, 400],
  L5: [25, 80, 200],
};

export const SYMBOL_NAMES: Record<SymbolCode, string> = {
  H1: 'Solar Crown',
  H2: 'Phoenix Hourglass',
  H3: 'Alchemist Compass',
  H4: 'Emerald Astrolabe',
  L1: 'Crimson Gear Ruby',
  L2: 'Amber Sunstone',
  L3: 'Jade Pendulum',
  L4: 'Cobalt Prism',
  L5: 'Ivory Moonstone',
  S: 'Astral Orrery',
  M: 'Chronos Orb',
  C: 'Aether Catalyst',
};

export const ORB_VALUES = [2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 50, 100, 250, 500];

export function cellHeatMult(level: number): number {
  if (level < 2) return 0;
  return Math.min(128, 1 << (level - 1));
}

export function isOrb(cell: CellValue | null | undefined): cell is OrbCell {
  return typeof cell === 'object' && cell !== null && cell.s === 'M';
}

export function cellCode(cell: CellValue): SymbolCode {
  return isOrb(cell) ? 'M' : cell;
}

export type ModeName = 'base' | 'ante_forge' | 'furnace_drop' | 'ember_spins' | 'solar_spins';

export interface ModeMeta {
  name: ModeName;
  cost: number;
  rtp: number;
  maxWinX: number;
  volatility: string;
  requiresConfirm: boolean;
  accent: string;
  icon: string;
}

export const MODES: ModeMeta[] = [
  {
    name: 'base',
    cost: 1.0,
    rtp: 96.30,
    maxWinX: 15000,
    volatility: 'Very High',
    requiresConfirm: false,
    accent: '#e8b349',
    icon: '⚙',
  },
  {
    name: 'ante_forge',
    cost: 1.5,
    rtp: 96.35,
    maxWinX: 15000,
    volatility: 'Very High',
    requiresConfirm: false,
    accent: '#f08b36',
    icon: '✦',
  },
  {
    name: 'furnace_drop',
    cost: 50,
    rtp: 96.40,
    maxWinX: 15000,
    volatility: 'Extreme',
    requiresConfirm: true,
    accent: '#2fd8c8',
    icon: '◈',
  },
  {
    name: 'ember_spins',
    cost: 100,
    rtp: 96.45,
    maxWinX: 15000,
    volatility: 'Extreme',
    requiresConfirm: true,
    accent: '#f05c2b',
    icon: '✹',
  },
  {
    name: 'solar_spins',
    cost: 300,
    rtp: 96.50,
    maxWinX: 15000,
    volatility: 'Extreme',
    requiresConfirm: true,
    accent: '#ffdb6e',
    icon: '☀',
  },
];

// Events emitted by math/engine.py & localSim.ts
export interface WinClusterEvent {
  sym: PaySymbol;
  count: number;
  positions: [number, number][];
  basePay: number;
  heatMult: number;
  win: number;
}

export interface RevealEvent {
  type: 'reveal';
  isBonus: boolean;
  spinIndex: number;
  spinsRemaining: number;
  board: Board;
  heat: HeatGrid;
  globalMult: number;
  runningTotal: number;
}

export interface WinTumbleEvent {
  type: 'winTumble';
  tumbleIndex: number;
  wins: WinClusterEvent[];
  stepWin: number;
  spinTumbleWin: number;
  heatUpgrades: [number, number, number][];
  heat: HeatGrid;
  runningTotal: number;
}

export interface RefillEvent {
  type: 'refill';
  spawned: CellValue[][];
  board: Board;
}

export interface CatalystEvent {
  type: 'catalyst';
  positions: [number, number][];
  heatUpgrades: [number, number, number][];
  heat: HeatGrid;
}

export interface OrbApplyEvent {
  type: 'orbApply';
  orbs: { pos: [number, number]; val: number }[];
  orbSum: number;
  globalMult: number;
  isBonus: boolean;
  spinTumbleWin: number;
  spinWin: number;
}

export interface SpinEndEvent {
  type: 'spinEnd';
  spinTumbleWin: number;
  spinMult: number;
  spinWin: number;
  runningTotal: number;
  scatters: [number, number][];
  peakHeat: number;
  tumbles: number;
}

export interface BonusTriggerEvent {
  type: 'bonusTrigger';
  tier: 'ember' | 'solar';
  scatters: number;
  scatterPos: [number, number][];
  spinsAwarded: number;
}

export interface BonusEnterEvent {
  type: 'bonusEnter';
  tier: 'ember' | 'solar';
  spinsAwarded: number;
  preMarked: boolean;
  heat: HeatGrid;
}

export interface RetriggerEvent {
  type: 'retrigger';
  scatters: number;
  scatterPos: [number, number][];
  extraSpins: number;
  spinsRemaining: number;
  boostHeat: boolean;
}

export interface BonusEndEvent {
  type: 'bonusEnd';
  tier: 'ember' | 'solar';
  bonusWin: number;
  totalWin: number;
  spinsPlayed: number;
  globalMult: number;
  peakHeat: number;
  bestSingleSpin: number;
  retriggers: number;
}

export interface MaxWinCapEvent {
  type: 'maxWinCap';
  payoutMultiplier: number;
}

export interface RoundEndEvent {
  type: 'roundEnd';
  payoutMultiplier: number;
  baseWin: number;
  freeWin: number;
  triggeredTier: 'ember' | 'solar' | null;
}

export type GameEvent =
  | RevealEvent
  | WinTumbleEvent
  | RefillEvent
  | CatalystEvent
  | OrbApplyEvent
  | SpinEndEvent
  | BonusTriggerEvent
  | BonusEnterEvent
  | RetriggerEvent
  | BonusEndEvent
  | MaxWinCapEvent
  | RoundEndEvent;

export interface RoundRecord {
  id: string;
  timestamp: number;
  mode: ModeName;
  cost: number;
  baseAmount: number; // micro units (API_AMOUNT_MULTIPLIER = 1.00)
  payoutMultiplier: number; // hundredths of base play
  events: GameEvent[];
  currency: string;
  title?: string;
  subtitle?: string;
}

export interface RgsConfig {
  minBet: number;
  maxBet: number;
  stepBet: number;
  defaultBetLevel: number;
  betLevels: number[];
  jurisdiction: {
    socialCasino: boolean;
    disabledFullscreen?: boolean;
    disabledTurbo?: boolean;
    disabledAutoplay?: boolean;
  };
  gameModes?: Record<string, { costMultiplier: number; maxBet?: number }>;
}

export interface ActiveRound {
  betID: number;
  amount: number;
  payout: number;
  payoutMultiplier: number;
  active: boolean;
  state: GameEvent[];
  mode?: ModeName;
  event?: string;
}

export type SpeedMode = 'normal' | 'turbo' | 'super';

export interface AutoplayOptions {
  rounds: number; // 0 = infinity
  stopOnFeature: boolean;
  lossLimitMultiplier: number; // 0 = disabled
  singleWinMultiplier: number; // 0 = disabled
}

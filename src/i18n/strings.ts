import { ModeName } from '../types/game';

export interface LocalePack {
  bet: string;
  bets: string;
  totalBet: string;
  betLevel: string;
  balance: string;
  win: string;
  totalWin: string;
  spin: string;
  autoplay: string;
  startAutoplay: string;
  confirmAutoplay: string;
  autoplayNote: string;
  bonusBuyTitle: string;
  bonusBuyBtn: string;
  buyAction: string;
  confirmModeTitle: string;
  confirmModeAction: string;
  costLabel: string;
  insufficientBalance: string;
  paytableTab: string;
  paysLabel: string;
  paysDesc: string;
  winFeature: string;
  currencyLabel: string;
  boughtTag: string;
  rulesBetClause: string;
  disclaimer: string;
  modeLabels: Record<ModeName, { title: string; short: string; desc: string }>;
}

export const REAL_STRINGS: LocalePack = {
  bet: 'BET',
  bets: 'Bets',
  totalBet: 'Total Bet',
  betLevel: 'Bet Size',
  balance: 'Balance',
  win: 'WIN',
  totalWin: 'Total Win',
  spin: 'SPIN',
  autoplay: 'Autoplay',
  startAutoplay: 'Confirm & Start Autoplay',
  confirmAutoplay: 'Confirm Autoplay',
  autoplayNote: 'Consecutive bets will be placed automatically at your selected bet size until stopped or a limit triggers.',
  bonusBuyTitle: 'Feature Modes',
  bonusBuyBtn: 'FEATURES',
  buyAction: 'BUY',
  confirmModeTitle: 'Confirm Feature Purchase',
  confirmModeAction: 'Confirm & Buy',
  costLabel: 'Cost',
  insufficientBalance: 'Insufficient balance for this bet amount.',
  paytableTab: 'Paytable',
  paysLabel: 'Pays',
  paysDesc: 'All winning symbols pay anywhere on the 6×5 grid when 8 or more identical symbols land simultaneously. Multipliers are listed as multiples of the base bet.',
  winFeature: 'Win Feature',
  currencyLabel: 'Currency',
  boughtTag: 'Instantly Activated',
  rulesBetClause: 'Each bet is strictly independent and stateless. No progressive jackpots, gamble features, or carry-over state exist between bets.',
  disclaimer:
    'Malfunction voids all pays and plays. Games are provided for entertainment purposes only. Each round outcome is determined independently and fairly by the Remote Gaming Server (or local simulator in standalone preview). Please play responsibly and within your limits.',
  modeLabels: {
    base: {
      title: 'Standard Spin',
      short: 'BASE',
      desc: 'Standard 6×5 scatter-pays cascading spin with forged cell multipliers, Chronos Orbs, and Aether Catalyst.',
    },
    ante_forge: {
      title: 'Overclocked Odds',
      short: 'BOOST',
      desc: 'Costs 1.5× base bet. Substantially increases Scatter Orrery, Chronos Orb, and Catalyst appearance rates.',
    },
    furnace_drop: {
      title: 'Forged Feature Spin',
      short: 'FORGED',
      desc: 'Costs 50× base bet. Single charged spin on a pre-marked grid with guaranteed win cluster, 2 Chronos Orbs, and 1 Aether Catalyst.',
    },
    ember_spins: {
      title: 'Ember Free Spins',
      short: 'EMBER',
      desc: 'Costs 100× base bet. Immediately triggers 4–5 Scatters (10–12 Free Spins) with persistent cell heat and global bonus multiplier.',
    },
    solar_spins: {
      title: 'Solar Super Spins',
      short: 'SOLAR',
      desc: 'Costs 300× base bet. Immediately triggers 6 Scatters (15 Solar Spins) where all 30 cells start pre-marked and orbs hit higher tiers.',
    },
  },
};

// Strictly compliant Stake.us Social Mode dictionary (zero prohibited terms!)
export const SOCIAL_STRINGS: LocalePack = {
  bet: 'PLAY',
  bets: 'Plays',
  totalBet: 'Total Play',
  betLevel: 'Play Size',
  balance: 'Balance',
  win: 'WIN',
  totalWin: 'Total Win',
  spin: 'PLAY',
  autoplay: 'Auto Play',
  startAutoplay: 'Confirm & Start Auto Play',
  confirmAutoplay: 'Confirm Auto Play',
  autoplayNote: 'Consecutive plays will start automatically at your selected play size until stopped or a limit triggers.',
  bonusBuyTitle: 'Feature Modes',
  bonusBuyBtn: 'FEATURES',
  buyAction: 'GET',
  confirmModeTitle: 'Confirm Feature Mode',
  confirmModeAction: 'Confirm & Play',
  costLabel: 'Play Amount',
  insufficientBalance: 'Insufficient balance for this play amount.',
  paytableTab: 'Win Table',
  paysLabel: 'Wins',
  paysDesc: 'All matching symbols win anywhere on the 6×5 grid when 8 or more identical symbols appear simultaneously. Rewards are listed as multiples of the base play amount.',
  winFeature: 'Play Feature',
  currencyLabel: 'Token',
  boughtTag: 'Instantly Triggered',
  rulesBetClause: 'Each play is strictly independent and stateless. No jackpots, continuation states, or carry-over state exist between plays.',
  disclaimer:
    'Malfunction voids all wins and plays. Games are provided for entertainment purposes only. Each round outcome is determined independently and fairly by the Remote Gaming Server (or local preview simulator). Please play responsibly.',
  modeLabels: {
    base: {
      title: 'Standard Play',
      short: 'BASE',
      desc: 'Standard 6×5 scatter-win cascading round with forged cell multipliers, Chronos Orbs, and Aether Catalyst.',
    },
    ante_forge: {
      title: 'Overclocked Odds',
      short: 'BOOST',
      desc: 'Can be played for 1.5× base play amount. Substantially increases Scatter Orrery, Chronos Orb, and Catalyst appearance rates.',
    },
    furnace_drop: {
      title: 'Forged Feature Round',
      short: 'FORGED',
      desc: 'Can be played for 50× base play amount. Single charged round on a pre-marked grid with guaranteed win cluster, 2 Chronos Orbs, and 1 Aether Catalyst.',
    },
    ember_spins: {
      title: 'Ember Free Spins',
      short: 'EMBER',
      desc: 'Can be played for 100× base play amount. Instantly triggers 4–5 Scatters (10–12 Free Spins) with persistent cell heat and global bonus multiplier.',
    },
    solar_spins: {
      title: 'Solar Super Spins',
      short: 'SOLAR',
      desc: 'Can be played for 300× base play amount. Instantly triggers 6 Scatters (15 Solar Spins) where all 30 cells start pre-marked and orbs hit higher tiers.',
    },
  },
};

export function getStrings(social: boolean): LocalePack {
  return social ? SOCIAL_STRINGS : REAL_STRINGS;
}

export interface CurrencyMeta {
  code: string;
  symbol: string;
  decimals: number;
  suffix?: boolean;
  social?: boolean;
}

export const CURRENCIES: Record<string, CurrencyMeta> = {
  USD: { code: 'USD', symbol: '$', decimals: 2 },
  EUR: { code: 'EUR', symbol: '€', decimals: 2 },
  CAD: { code: 'CAD', symbol: 'CA$', decimals: 2 },
  MXN: { code: 'MXN', symbol: 'MX$', decimals: 2 },
  JPY: { code: 'JPY', symbol: '¥', decimals: 0 },
  USDT: { code: 'USDT', symbol: ' USDT', decimals: 2, suffix: true },
  BTC: { code: 'BTC', symbol: ' BTC', decimals: 6, suffix: true },
  XSC: { code: 'XSC', symbol: ' SC', decimals: 2, suffix: true, social: true },
  XGC: { code: 'XGC', symbol: ' GC', decimals: 2, suffix: true, social: true },
};

/**
 * Precision-aware currency formatter supporting fractional-cent wins ($0.0025 etc.)
 * and strict Stake.us formatting (never prefixes XSC/XGC with "$").
 */
export function formatAmount(units: number, currencyCode: string): string {
  const meta = CURRENCIES[currencyCode.toUpperCase()] ?? {
    code: currencyCode.toUpperCase(),
    symbol: ` ${currencyCode.toUpperCase()}`,
    decimals: 2,
    suffix: true,
  };
  const abs = Math.abs(units);
  let decimals = meta.decimals;

  // Fractional-cent precision guard for sub-10-cent bets / payouts
  if (!meta.suffix && meta.code !== 'JPY' && abs > 0 && abs < 0.1) {
    const rounded2 = Math.round(abs * 100) / 100;
    if (Math.abs(abs - rounded2) > 0.00001) {
      decimals = Math.abs(abs * 1000 - Math.round(abs * 1000)) > 0.001 ? 4 : 3;
    }
  } else if (meta.code === 'JPY' && abs > 0 && abs < 1) {
    decimals = 2;
  } else if ((meta.code === 'XSC' || meta.code === 'XGC' || meta.code === 'USDT') && abs > 0 && abs < 0.1) {
    const rounded2 = Math.round(abs * 100) / 100;
    if (Math.abs(abs - rounded2) > 0.00001) {
      decimals = 4;
    }
  }

  const formatted = units.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  if (meta.suffix) {
    return `${formatted}${meta.symbol}`;
  }
  return `${meta.symbol}${formatted}`;
}

export function formatMicro(micro: number, currencyCode: string): string {
  return formatAmount(micro / 1_000_000, currencyCode);
}

import {
  ActiveRound,
  API_AMOUNT_MULTIPLIER,
  GameEvent,
  ModeName,
  MODES,
  RgsConfig,
} from '../types/game';
import { simulateLocalRound } from '../game/localSim';

export interface LaunchParams {
  sessionID: string;
  rgsUrl: string;
  lang: string;
  currency: string;
  device: string;
  social: boolean;
  demo: boolean;
}

export interface AuthResult {
  isRemote: boolean;
  balance: number; // micro units
  currency: string;
  config: RgsConfig;
  round: ActiveRound | null;
  error?: string;
}

export interface PlayResult {
  balance: number;
  round: ActiveRound;
}

export function readLaunchParams(): LaunchParams {
  const qp = new URLSearchParams(window.location.search);
  const social = qp.get('social') === 'true';
  return {
    sessionID: qp.get('sessionID') ?? '',
    rgsUrl: qp.get('rgs_url') ?? '',
    lang: qp.get('lang') ?? 'en',
    currency: (qp.get('currency') ?? (social ? 'XSC' : 'USD')).toUpperCase(),
    device: qp.get('device') ?? (window.innerWidth <= 768 ? 'mobile' : 'desktop'),
    social,
    demo: qp.get('demo') === 'true' || !qp.get('rgs_url'),
  };
}

// Default bet levels include required $0.01, $0.02, $0.05 small-denomination tiers
export const LOCAL_BET_LEVELS = [
  10_000,     // 0.01
  20_000,     // 0.02
  50_000,     // 0.05
  100_000,    // 0.10
  200_000,    // 0.20
  400_000,    // 0.40
  600_000,    // 0.60
  1_000_000,  // 1.00
  2_000_000,  // 2.00
  4_000_000,  // 4.00
  5_000_000,  // 5.00
  10_000_000, // 10.00
  20_000_000, // 20.00
  50_000_000, // 50.00
  100_000_000,// 100.00
];

export class RgsClient {
  public readonly params: LaunchParams;
  public readonly isRemote: boolean;
  private localBalance = 10_000 * API_AMOUNT_MULTIPLIER; // 10,000.00 demo balance
  private localBetId = 1000;
  private localCurrency: string;
  private localSocial: boolean;
  private activeLocalRound: ActiveRound | null = null;
  private baseEndpoint: string;

  constructor(params: LaunchParams) {
    this.params = params;
    this.isRemote = Boolean(params.rgsUrl && params.rgsUrl.trim().length > 0);
    this.localCurrency = params.currency;
    this.localSocial = params.social;
    const raw = params.rgsUrl.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    this.baseEndpoint = raw ? `https://${raw}` : '';
  }

  private async postJson<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const res = await fetch(`${this.baseEndpoint}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      // Plain text error body (e.g. Bad Request)
    }
    if (!res.ok) {
      const code = (parsed.error as string) || `HTTP_${res.status}`;
      const msg = (parsed.message as string) || text || `Server responded ${res.status}`;
      const err = new Error(msg) as Error & { code?: string; status?: number };
      err.code = code;
      err.status = res.status;
      throw err;
    }
    return parsed as T;
  }

  public setLocalCurrency(currency: string): void {
    this.localCurrency = currency.toUpperCase();
  }

  public setLocalSocial(social: boolean): void {
    this.localSocial = social;
    if (social && !['XSC', 'XGC'].includes(this.localCurrency)) {
      this.localCurrency = 'XSC';
    } else if (!social && ['XSC', 'XGC'].includes(this.localCurrency)) {
      this.localCurrency = 'USD';
    }
  }

  public getLocalBalance(): number {
    return this.localBalance;
  }

  public topUpLocalBalance(): number {
    this.localBalance = Math.max(this.localBalance, 10_000 * API_AMOUNT_MULTIPLIER);
    return this.localBalance;
  }

  public async authenticate(): Promise<AuthResult> {
    if (!this.isRemote) {
      return {
        isRemote: false,
        balance: this.localBalance,
        currency: this.localCurrency,
        config: {
          minBet: LOCAL_BET_LEVELS[0],
          maxBet: LOCAL_BET_LEVELS[LOCAL_BET_LEVELS.length - 1],
          stepBet: 10_000,
          defaultBetLevel: 1_000_000,
          betLevels: [...LOCAL_BET_LEVELS],
          jurisdiction: { socialCasino: this.localSocial },
          gameModes: Object.fromEntries(MODES.map((m) => [m.name, { costMultiplier: m.cost }])),
        },
        round: null,
      };
    }

    try {
      const data = await this.postJson<{
        balance: { amount: number; currency: string };
        config: RgsConfig;
        round?: ActiveRound | null;
      }>('/wallet/authenticate', {
        sessionID: this.params.sessionID,
      });
      return {
        isRemote: true,
        balance: data.balance.amount,
        currency: (data.balance.currency || this.params.currency).toUpperCase(),
        config: data.config,
        round: data.round ?? null,
      };
    } catch (e) {
      const err = e as Error & { code?: string };
      return {
        isRemote: true,
        balance: 0,
        currency: this.params.currency,
        config: {
          minBet: 10_000,
          maxBet: 100_000_000,
          stepBet: 10_000,
          defaultBetLevel: 1_000_000,
          betLevels: [...LOCAL_BET_LEVELS],
          jurisdiction: { socialCasino: this.params.social },
        },
        round: null,
        error: err.message || 'Unable to connect to the Remote Gaming Server.',
      };
    }
  }

  public async play(amount: number, mode: ModeName): Promise<PlayResult> {
    const meta = MODES.find((m) => m.name === mode) ?? MODES[0];
    if (!this.isRemote) {
      const debit = Math.round(amount * meta.cost);
      if (debit > this.localBalance) {
        const err = new Error('Insufficient balance') as Error & { code?: string };
        err.code = 'ERR_IPB';
        throw err;
      }
      this.localBalance -= debit;
      const rd = simulateLocalRound(mode, ++this.localBetId);
      const payoutMicro = Math.round((amount * rd.payoutMultiplier) / 100);
      const round: ActiveRound = {
        betID: rd.id,
        amount,
        payout: payoutMicro,
        payoutMultiplier: rd.payoutMultiplier,
        active: payoutMicro > 0,
        state: rd.events as GameEvent[],
        mode,
      };
      this.activeLocalRound = round.active ? round : null;
      return { balance: this.localBalance, round };
    }

    const data = await this.postJson<{
      balance: { amount: number };
      round: ActiveRound;
    }>('/wallet/play', {
      sessionID: this.params.sessionID,
      amount: Math.round(amount),
      mode,
    });
    return { balance: data.balance.amount, round: data.round };
  }

  public async endRound(round: ActiveRound): Promise<number> {
    // Stake Engine rule: ONLY call /end-round when round.active === true (winning rounds)
    if (!round.active) {
      return this.isRemote ? -1 : this.localBalance;
    }
    if (!this.isRemote) {
      if (this.activeLocalRound && this.activeLocalRound.betID === round.betID) {
        this.localBalance += round.payout;
        this.activeLocalRound = null;
      }
      return this.localBalance;
    }
    const data = await this.postJson<{ balance: { amount: number } }>('/wallet/end-round', {
      sessionID: this.params.sessionID,
    });
    return data.balance.amount;
  }

  public async recordEvent(eventKey: string): Promise<void> {
    if (!this.isRemote) return;
    try {
      await this.postJson('/bet/event', {
        sessionID: this.params.sessionID,
        event: eventKey.slice(0, 32),
      });
    } catch {
      // Non-fatal resume checkpoint
    }
  }
}

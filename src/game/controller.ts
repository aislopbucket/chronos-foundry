import {
  ActiveRound,
  AutoplayOptions,
  cellHeatMult,
  GameEvent,
  ModeName,
  MODES,
  RoundRecord,
  SpeedMode,
} from '../types/game';
import { FoundryRenderer } from './renderer';
import { SoundEngine } from '../audio/soundEngine';
import { RgsClient } from '../rgs/client';
import { formatMicro } from '../i18n/strings';

export type OverlayState =
  | { kind: 'none' }
  | { kind: 'curtain'; tier: 'ember' | 'solar'; spins: number; preMarked: boolean }
  | { kind: 'retrigger'; extra: number; totalRemaining: number; boostHeat: boolean }
  | {
      kind: 'bigWin';
      tier: 'BIG WIN' | 'MEGA WIN' | 'EPIC WIN' | 'GRAND OVERLOAD';
      targetAmount: number;
      currentAmount: number;
      multX: number;
    }
  | {
      kind: 'bonusSummary';
      tier: 'ember' | 'solar';
      bonusWin: number;
      totalWin: number;
      spinsPlayed: number;
      globalMult: number;
      peakHeat: number;
      bestSingleSpin: number;
      retriggers: number;
    };

export interface ControllerSnapshot {
  busy: boolean;
  replaying: boolean;
  balance: number;
  currency: string;
  social: boolean;
  betLevels: number[];
  betIndex: number;
  mode: ModeName;
  speed: SpeedMode;
  winDisplay: number; // micro units currently displayed (incrementally updated!)
  spinTumbleCount: number;
  inBonus: boolean;
  bonusTier: 'ember' | 'solar' | null;
  bonusSpinsLeft: number;
  bonusSpinIndex: number;
  globalMult: number;
  autoplayRemaining: number | null; // null = off, 0 = infinity, >0 = left
  overlay: OverlayState;
  history: RoundRecord[];
  errorBanner: string | null;
  statusText: string;
}

type Listener = (snap: ControllerSnapshot) => void;

export class GameController {
  private renderer: FoundryRenderer;
  private audio: SoundEngine;
  private rgs: RgsClient;
  private listeners = new Set<Listener>();

  public state: ControllerSnapshot;
  private skipRequested = false;
  private overlayResolver: (() => void) | null = null;
  private autoplayOpts: AutoplayOptions | null = null;
  private autoplayStartBalance = 0;
  private autoplayStopRequested = false;
  private replayPaused = false;
  private abortReplay = false;
  private bigWinRaf: number | null = null;

  constructor(
    renderer: FoundryRenderer,
    audio: SoundEngine,
    rgs: RgsClient,
    initial: Partial<ControllerSnapshot>,
  ) {
    this.renderer = renderer;
    this.audio = audio;
    this.rgs = rgs;
    this.state = {
      busy: false,
      replaying: false,
      balance: initial.balance ?? 10_000_000_000,
      currency: initial.currency ?? 'USD',
      social: initial.social ?? false,
      betLevels: initial.betLevels ?? [10_000, 1_000_000],
      betIndex: initial.betIndex ?? 0,
      mode: 'base',
      speed: 'normal',
      winDisplay: 0,
      spinTumbleCount: 0,
      inBonus: false,
      bonusTier: null,
      bonusSpinsLeft: 0,
      bonusSpinIndex: 0,
      globalMult: 0,
      autoplayRemaining: null,
      overlay: { kind: 'none' },
      history: [],
      errorBanner: null,
      statusText: '',
    };

    this.renderer.setOnColLand((col, scTotal) => {
      if (scTotal > 0) this.audio.scatterLand(scTotal);
      else this.audio.reelLand(col);
    });
  }

  public subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn({ ...this.state });
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const snap = { ...this.state, history: [...this.state.history] };
    for (const fn of this.listeners) fn(snap);
  }

  private speedFactor(): number {
    return this.state.speed === 'super' ? 2.6 : this.state.speed === 'turbo' ? 1.65 : 1.0;
  }

  private sleep(ms: number): Promise<void> {
    if (this.skipRequested) return Promise.resolve();
    const scaled = Math.max(25, ms / this.speedFactor());
    return new Promise((resolve) => {
      const id = window.setTimeout(resolve, scaled);
      // Fast check if skip requested mid-wait
      const check = () => {
        if (this.skipRequested) { clearTimeout(id); resolve(); }
      };
      window.setTimeout(check, Math.min(80, scaled));
    });
  }

  private waitPause(): Promise<void> {
    if (!this.replayPaused) return Promise.resolve();
    return new Promise((resolve) => {
      const poll = () => {
        if (!this.replayPaused || this.abortReplay) resolve();
        else window.setTimeout(poll, 60);
      };
      poll();
    });
  }

  public currentBet(): number {
    return this.state.betLevels[this.state.betIndex] ?? this.state.betLevels[0] ?? 1_000_000;
  }

  public currentModeMeta() {
    return MODES.find((m) => m.name === this.state.mode) ?? MODES[0];
  }

  public setBetIndex(idx: number): void {
    if (this.state.busy || this.state.replaying) return;
    this.state.betIndex = Math.max(0, Math.min(this.state.betLevels.length - 1, idx));
    this.audio.uiClick();
    this.emit();
  }

  public stepBet(delta: number): void {
    this.setBetIndex(this.state.betIndex + delta);
  }

  public setMode(mode: ModeName): void {
    if (this.state.busy || this.state.replaying) return;
    this.state.mode = mode;
    this.renderer.setAnteGlow(mode === 'ante_forge');
    this.audio.uiClick();
    this.emit();
  }

  public cycleSpeed(): void {
    const order: SpeedMode[] = ['normal', 'turbo', 'super'];
    this.state.speed = order[(order.indexOf(this.state.speed) + 1) % order.length];
    this.audio.uiClick();
    this.emit();
  }

  public setSocial(social: boolean): void {
    this.state.social = social;
    if (!this.rgs.isRemote) {
      this.rgs.setLocalSocial(social);
      if (social && !['XSC', 'XGC'].includes(this.state.currency)) this.state.currency = 'XSC';
      else if (!social && ['XSC', 'XGC'].includes(this.state.currency)) this.state.currency = 'USD';
    }
    this.emit();
  }

  public setCurrency(currency: string): void {
    if (this.rgs.isRemote) return;
    this.rgs.setLocalCurrency(currency);
    this.state.currency = currency;
    this.emit();
  }

  public topUpDemo(): void {
    if (this.rgs.isRemote) return;
    this.state.balance = this.rgs.topUpLocalBalance();
    this.state.errorBanner = null;
    this.audio.uiClick();
    this.emit();
  }

  public clearError(): void {
    this.state.errorBanner = null;
    this.emit();
  }

  public requestSkipOrDismiss(): void {
    if (this.overlayResolver) {
      const fn = this.overlayResolver;
      this.overlayResolver = null;
      fn();
      return;
    }
    if (this.state.busy) {
      this.skipRequested = true;
    }
  }

  public stopAutoplay(): void {
    this.autoplayStopRequested = true;
    this.autoplayOpts = null;
    this.state.autoplayRemaining = null;
    this.emit();
  }

  public startAutoplay(opts: AutoplayOptions): void {
    if (this.state.busy || this.state.replaying) return;
    this.autoplayOpts = opts;
    this.autoplayStartBalance = this.state.balance;
    this.autoplayStopRequested = false;
    this.state.autoplayRemaining = opts.rounds;
    this.emit();
    this.spin(this.state.mode);
  }

  public stopReplay(): void {
    this.abortReplay = true;
    this.replayPaused = false;
    this.skipRequested = true;
    if (this.overlayResolver) {
      this.overlayResolver();
      this.overlayResolver = null;
    }
  }

  public toggleReplayPause(): boolean {
    this.replayPaused = !this.replayPaused;
    return this.replayPaused;
  }

  public async resumeActiveRound(round: ActiveRound): Promise<void> {
    if (!round || !round.state || round.state.length === 0) return;
    const betIdx = this.state.betLevels.findIndex((b) => b === round.amount);
    if (betIdx >= 0) this.state.betIndex = betIdx;
    this.state.busy = true;
    this.state.statusText = 'Resuming active round…';
    this.emit();
    await this.playEvents(round.state, round.amount, false);
    if (round.active) {
      const newBal = await this.rgs.endRound(round);
      if (newBal >= 0) this.state.balance = newBal;
    }
    this.state.busy = false;
    this.state.statusText = '';
    this.emit();
  }

  public async spin(modeOverride?: ModeName): Promise<void> {
    if (this.state.busy || this.state.replaying) return;
    const mode = modeOverride ?? this.state.mode;
    const meta = MODES.find((m) => m.name === mode) ?? MODES[0];
    const baseAmt = this.currentBet();
    const debit = Math.round(baseAmt * meta.cost);

    if (debit > this.state.balance) {
      this.state.errorBanner = this.state.social
        ? 'Insufficient balance for this play amount.'
        : 'Insufficient balance for this bet amount.';
      this.stopAutoplay();
      this.emit();
      return;
    }

    this.audio.unlock();
    this.audio.spinStart();
    this.skipRequested = false;
    this.state.errorBanner = null;
    this.state.busy = true;
    this.state.winDisplay = 0;
    this.state.spinTumbleCount = 0;
    this.state.globalMult = 0;
    this.state.statusText = '';
    this.renderer.setGlobalMult(0);
    this.renderer.dropOutBoard(this.speedFactor());
    this.emit();

    let round: ActiveRound | null = null;
    try {
      const res = await this.rgs.play(baseAmt, mode);
      this.state.balance = res.balance;
      round = res.round;
      this.emit();
    } catch (e) {
      const err = e as Error & { code?: string };
      this.state.errorBanner = err.code === 'ERR_IPB'
        ? (this.state.social ? 'Insufficient balance for this play amount.' : 'Insufficient balance for this bet amount.')
        : (err.message || 'Server error while starting round.');
      this.state.busy = false;
      this.renderer.clearHighlights();
      this.stopAutoplay();
      this.emit();
      return;
    }

    await this.sleep(160);
    const triggeredBonus = await this.playEvents(round.state, baseAmt, false);

    // Record history
    this.state.history.unshift({
      id: `#${round.betID}`,
      timestamp: Date.now(),
      mode,
      cost: meta.cost,
      baseAmount: baseAmt,
      payoutMultiplier: round.payoutMultiplier,
      events: round.state,
      currency: this.state.currency,
    });
    if (this.state.history.length > 30) this.state.history.pop();

    // Settle winning round ONLY when active === true (Stake Engine requirement)
    if (round.active) {
      try {
        const finalBal = await this.rgs.endRound(round);
        if (finalBal >= 0) this.state.balance = finalBal;
      } catch {
        // Retry once quietly
        try {
          const finalBal = await this.rgs.endRound(round);
          if (finalBal >= 0) this.state.balance = finalBal;
        } catch {
          // Leave UI accurate; /authenticate restores if needed
        }
      }
    }

    this.state.busy = false;
    this.state.inBonus = false;
    this.state.bonusTier = null;
    this.state.bonusSpinsLeft = 0;
    this.renderer.setBonusMode('base');
    this.renderer.setGlobalMult(0);
    this.renderer.clearHighlights();
    this.audio.setMood('base');
    this.state.statusText = '';
    this.emit();

    // Autoplay continuation checks
    if (this.autoplayOpts && !this.autoplayStopRequested) {
      const opts = this.autoplayOpts;
      const winX = round.payoutMultiplier / 100;
      const lost = this.autoplayStartBalance - this.state.balance;
      const hitLossLimit = opts.lossLimitMultiplier > 0 && lost >= baseAmt * opts.lossLimitMultiplier;
      const hitWinLimit = opts.singleWinMultiplier > 0 && winX >= opts.singleWinMultiplier;
      const hitFeature = opts.stopOnFeature && triggeredBonus;

      let remaining = this.state.autoplayRemaining ?? 0;
      if (remaining > 0) remaining--;

      if (hitLossLimit || hitWinLimit || hitFeature || (opts.rounds > 0 && remaining <= 0)) {
        this.stopAutoplay();
      } else {
        this.state.autoplayRemaining = opts.rounds === 0 ? 0 : remaining;
        this.emit();
        window.setTimeout(() => {
          if (this.autoplayOpts && !this.autoplayStopRequested && !this.state.busy) {
            this.spin(this.state.mode);
          }
        }, 420);
      }
    }
  }

  public async playReplay(record: RoundRecord): Promise<void> {
    if (this.state.busy || this.state.replaying) return;
    this.stopAutoplay();
    this.audio.unlock();
    this.abortReplay = false;
    this.replayPaused = false;
    this.skipRequested = false;
    this.state.replaying = true;
    this.state.winDisplay = 0;
    this.state.globalMult = 0;
    this.renderer.setGlobalMult(0);
    this.state.statusText = `REPLAY · ${record.mode}`;
    this.emit();

    await this.playEvents(record.events, record.baseAmount || this.currentBet(), true);

    this.state.replaying = false;
    this.state.inBonus = false;
    this.state.bonusTier = null;
    this.state.globalMult = 0;
    this.renderer.setBonusMode('base');
    this.renderer.setGlobalMult(0);
    this.renderer.clearHighlights();
    this.audio.setMood('base');
    this.state.statusText = '';
    this.emit();
  }

  private async playEvents(events: GameEvent[], baseAmount: number, isReplay: boolean): Promise<boolean> {
    let triggeredBonus = false;
    const toMicro = (hundredths: number) => Math.round((baseAmount * hundredths) / 100);
    let currentBoard = null as null | GameEvent['type'];
    void currentBoard;
    let lastWinTotal = 0;

    for (const ev of events) {
      if (isReplay) {
        if (this.abortReplay) break;
        await this.waitPause();
        if (this.abortReplay) break;
      }

      if (ev.type === 'reveal') {
        this.skipRequested = false;
        this.state.spinTumbleCount = 0;
        if (ev.isBonus) {
          this.state.bonusSpinIndex = ev.spinIndex;
          this.state.bonusSpinsLeft = ev.spinsRemaining;
          if (!isReplay) this.rgs.recordEvent(`fs_${ev.spinIndex}`);
        }
        this.state.globalMult = ev.globalMult;
        this.renderer.setGlobalMult(ev.globalMult);
        this.state.winDisplay = toMicro(ev.runningTotal);
        this.emit();

        // Check anticipation audio hint
        let scs = 0;
        for (const col of ev.board) for (const cell of col) if (cell === 'S') scs++;
        if (scs >= (ev.isBonus ? 2 : 3)) this.audio.setMood('anticipation');

        const waitMs = this.renderer.revealBoard(ev.board, ev.heat, ev.isBonus, this.speedFactor());
        await this.sleep(waitMs + 140);
        if (ev.isBonus) {
          this.audio.setMood(this.state.bonusTier === 'solar' ? 'solar' : 'ember');
        } else {
          this.audio.setMood('base');
        }
      } else if (ev.type === 'winTumble') {
        this.state.spinTumbleCount = ev.tumbleIndex;
        const allPos: [number, number][] = [];
        const popups: { sym: string; count: number; x: number; y: number; text: string; sub?: string }[] = [];
        for (const w of ev.wins) {
          let sx = 0; let sy = 0;
          for (const [c, r] of w.positions) {
            allPos.push([c, r]);
            const ctr = this.renderer.cellCenter(c, r);
            sx += ctr.x; sy += ctr.y;
          }
          const avgX = sx / w.positions.length;
          const avgY = sy / w.positions.length;
          popups.push({
            sym: w.sym,
            count: w.count,
            x: avgX,
            y: avgY,
            text: formatMicro(toMicro(w.win), this.state.currency),
            sub: w.heatMult > 1 ? `${w.count}× ${w.sym} · HEAT ${w.heatMult}×` : `${w.count}× ${w.sym}`,
          });
        }
        this.renderer.highlightWinners(allPos, popups);
        this.audio.winTumble(ev.tumbleIndex, Math.max(...ev.wins.map((w) => w.heatMult)));
        // Incremental live payout counter update (Stake Engine requirement!)
        this.state.winDisplay = toMicro(ev.runningTotal);
        lastWinTotal = ev.runningTotal;
        this.emit();
        await this.sleep(640);

        this.renderer.shatterWinners(allPos);
        this.audio.shatter();
        await this.sleep(240);

        this.renderer.setHeat(ev.heat, ev.heatUpgrades);
        if (ev.heatUpgrades.length > 0) this.audio.heatUpgrade();
      } else if (ev.type === 'catalyst') {
        this.renderer.triggerCatalystFX(ev.positions);
        this.audio.catalystShockwave();
        await this.sleep(360);
        this.renderer.setHeat(ev.heat, ev.heatUpgrades);
        await this.sleep(480);
      } else if (ev.type === 'refill') {
        const ms = this.renderer.applyRefill(ev.board, ev.spawned, this.speedFactor());
        await this.sleep(ms + 110);
      } else if (ev.type === 'orbApply') {
        await new Promise<void>((resolve) => {
          this.audio.orbZap(0);
          let runningM = ev.isBonus ? ev.globalMult - ev.orbSum : 0;
          this.renderer.fireOrbBeams(
            ev.orbs,
            (val) => {
              runningM += val;
              this.renderer.setGlobalMult(runningM, true);
              this.state.globalMult = runningM;
              this.audio.orbZap(0);
              this.emit();
            },
            () => {
              this.renderer.setGlobalMult(ev.globalMult, true);
              this.state.globalMult = ev.globalMult;
              this.audio.crucibleSlam();
              this.state.winDisplay = toMicro(ev.spinWin + Math.max(0, lastWinTotal - ev.spinTumbleWin));
              this.emit();
              resolve();
            },
          );
        });
        await this.sleep(540);
      } else if (ev.type === 'spinEnd') {
        this.state.winDisplay = toMicro(ev.runningTotal);
        lastWinTotal = ev.runningTotal;
        this.renderer.clearHighlights();
        this.emit();
        if (ev.spinWin > 0) await this.sleep(ev.spinMult > 1 ? 520 : 320);
        else await this.sleep(160);
      } else if (ev.type === 'bonusTrigger') {
        triggeredBonus = true;
        this.renderer.pulseScatters(ev.scatterPos);
        this.audio.scatterLand(ev.scatters);
        await this.sleep(900);
      } else if (ev.type === 'bonusEnter') {
        this.state.inBonus = true;
        this.state.bonusTier = ev.tier;
        this.state.bonusSpinsLeft = ev.spinsAwarded;
        this.state.bonusSpinIndex = 0;
        this.audio.bonusCurtain();
        await this.showOverlay(
          { kind: 'curtain', tier: ev.tier, spins: ev.spinsAwarded, preMarked: ev.preMarked },
          2400,
        );
        this.renderer.setBonusMode(ev.tier);
        this.renderer.setHeat(ev.heat);
        this.audio.setMood(ev.tier === 'solar' ? 'solar' : 'ember');
        this.emit();
      } else if (ev.type === 'retrigger') {
        this.renderer.pulseScatters(ev.scatterPos);
        this.audio.retriggerBell();
        this.state.bonusSpinsLeft = ev.spinsRemaining;
        this.emit();
        await this.showOverlay(
          { kind: 'retrigger', extra: ev.extraSpins, totalRemaining: ev.spinsRemaining, boostHeat: ev.boostHeat },
          1650,
        );
      } else if (ev.type === 'bonusEnd') {
        this.audio.bonusCurtain();
        await this.showOverlay(
          {
            kind: 'bonusSummary',
            tier: ev.tier,
            bonusWin: toMicro(ev.bonusWin),
            totalWin: toMicro(ev.totalWin),
            spinsPlayed: ev.spinsPlayed,
            globalMult: ev.globalMult,
            peakHeat: cellHeatMult(ev.peakHeat),
            bestSingleSpin: toMicro(ev.bestSingleSpin),
            retriggers: ev.retriggers,
          },
          4200,
        );
      } else if (ev.type === 'roundEnd') {
        const finalMicro = toMicro(ev.payoutMultiplier);
        this.state.winDisplay = finalMicro;
        this.emit();
        const multX = ev.payoutMultiplier / 100;
        if (multX >= 20) {
          await this.runBigWinCelebration(finalMicro, multX);
        }
      }
    }
    return triggeredBonus;
  }

  private showOverlay(ov: OverlayState, autoMs: number): Promise<void> {
    this.state.overlay = ov;
    this.emit();
    return new Promise((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        this.overlayResolver = null;
        this.state.overlay = { kind: 'none' };
        this.emit();
        resolve();
      };
      this.overlayResolver = done;
      window.setTimeout(done, this.state.speed === 'super' ? Math.min(900, autoMs) : autoMs);
    });
  }

  private runBigWinCelebration(finalMicro: number, multX: number): Promise<void> {
    const tier: 'BIG WIN' | 'MEGA WIN' | 'EPIC WIN' | 'GRAND OVERLOAD' =
      multX >= 5000 ? 'GRAND OVERLOAD' : multX >= 250 ? 'EPIC WIN' : multX >= 75 ? 'MEGA WIN' : 'BIG WIN';
    const durMs = multX >= 250 ? 4400 : multX >= 75 ? 3400 : 2500;
    this.audio.startBigWinLoop();
    this.renderer.setCoinFountain(true);
    this.renderer.addShake(multX >= 250 ? 14 : 8);

    return new Promise((resolve) => {
      let closed = false;
      const start = performance.now();

      const finish = () => {
        if (closed) return;
        closed = true;
        if (this.bigWinRaf !== null) { cancelAnimationFrame(this.bigWinRaf); this.bigWinRaf = null; }
        this.audio.stopBigWinLoop();
        this.renderer.setCoinFountain(false);
        this.state.overlay = { kind: 'bigWin', tier, targetAmount: finalMicro, currentAmount: finalMicro, multX };
        this.emit();
        this.overlayResolver = () => {
          this.overlayResolver = null;
          this.state.overlay = { kind: 'none' };
          this.emit();
          resolve();
        };
        window.setTimeout(() => {
          if (this.overlayResolver) {
            const fn = this.overlayResolver;
            fn();
          }
        }, 1200);
      };

      this.overlayResolver = finish;

      const tick = (now: number) => {
        if (closed) return;
        const p = Math.min(1, (now - start) / durMs);
        const eased = 1 - Math.pow(1 - p, 3);
        const cur = Math.round(finalMicro * eased);
        this.state.overlay = { kind: 'bigWin', tier, targetAmount: finalMicro, currentAmount: cur, multX };
        this.emit();
        if (p < 1) this.bigWinRaf = requestAnimationFrame(tick);
        else finish();
      };
      this.bigWinRaf = requestAnimationFrame(tick);
    });
  }
}

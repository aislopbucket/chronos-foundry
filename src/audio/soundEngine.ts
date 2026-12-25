/**
 * Chronos Foundry — Sample-Powered Studio Audio Engine.
 * Zero external runtime URLs (100% locally bundled, Stake Engine XSS compliant).
 *
 * Background Music (Kevin MacLeod — incompetech.com, CC BY 4.0):
 *   - Base Observatory:  "Crusade" (French horns, trombones, deep percussion)
 *   - Ember Free Spins:  "Volatile Reaction" (7/4 blasting brass & timpani)
 *   - Solar Super Spins: "Black Vortex" (163 BPM epic driving action orchestra)
 *
 * Sound Effects (Real recorded & ffmpeg-mastered CC0 1.0 foley — Kenney.nl & OpenGameArt):
 *   - Stereo-panned column lands, cathedral bell scatters, glass/metal cluster shatters,
 *     anvil heat upgrades, thunderous Catalyst shockwaves, lightning orb zaps,
 *     heavy iron crucible/vault slams, coin shower loops, and crisp brass UI clicks.
 */

export type MusicMood = 'idle' | 'base' | 'anticipation' | 'ember' | 'solar';

type SfxKey =
  | 'ui_click'
  | 'spin_start'
  | 'land_0'
  | 'land_1'
  | 'scatter'
  | 'win_chime'
  | 'win_hit'
  | 'shatter'
  | 'heat_up'
  | 'catalyst'
  | 'orb_zap'
  | 'crucible_slam'
  | 'curtain'
  | 'retrigger'
  | 'fanfare'
  | 'coin_1'
  | 'coin_2'
  | 'coin_3';

const SFX_KEYS: SfxKey[] = [
  'ui_click', 'spin_start', 'land_0', 'land_1', 'scatter',
  'win_chime', 'win_hit', 'shatter', 'heat_up', 'catalyst',
  'orb_zap', 'crucible_slam', 'curtain', 'retrigger', 'fanfare',
  'coin_1', 'coin_2', 'coin_3',
];

const MUSIC_URLS = {
  base: './audio/bgm_base.mp3',
  ember: './audio/bgm_ember.mp3',
  solar: './audio/bgm_solar.mp3',
} as const;

type MusicKey = keyof typeof MUSIC_URLS;

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private buffers = new Map<SfxKey, AudioBuffer>();
  private loadingPromise: Promise<void> | null = null;

  // HTMLAudioElement tracks stream fast & loop cleanly without blocking initial decode
  private tracks = new Map<MusicKey, { el: HTMLAudioElement; src: MediaElementAudioSourceNode; gain: GainNode; curVol: number; targetVol: number }>();
  private activeTrack: MusicKey | null = null;
  private duckLevel = 1.0;
  private fadeTimer: number | null = null;

  public muted = false;
  public musicVol = 0.48;
  public sfxVol = 0.85;

  private mood: MusicMood = 'idle';
  private coinTimer: number | null = null;

  public unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.musicBus = this.ctx.createGain();
      this.sfxBus = this.ctx.createGain();

      // Gentle master dynamics compressor keeps layered impacts huge yet distortion-free
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.005;
      comp.release.value = 0.14;

      this.musicBus.connect(this.masterGain);
      this.sfxBus.connect(comp);
      comp.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.applyGains();
      this.initMusicTracks();
      this.preloadSfx();
      this.startCrossfadeLoop();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.ensureActiveTrackPlaying();
  }

  private initMusicTracks(): void {
    if (!this.ctx || !this.musicBus) return;
    (['base', 'ember', 'solar'] as MusicKey[]).forEach((key) => {
      const el = new Audio(MUSIC_URLS[key]);
      el.loop = true;
      el.preload = key === 'base' ? 'auto' : 'metadata';
      const src = this.ctx!.createMediaElementSource(el);
      const gain = this.ctx!.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(this.musicBus!);
      this.tracks.set(key, { el, src, gain, curVol: 0, targetVol: 0 });
    });
  }

  private preloadSfx(): void {
    if (this.loadingPromise || !this.ctx) return;
    const ctx = this.ctx;
    this.loadingPromise = Promise.all(
      SFX_KEYS.map(async (key) => {
        try {
          const res = await fetch(`./audio/sfx/${key}.mp3`);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const buf = await ctx.decodeAudioData(arr);
          this.buffers.set(key, buf);
        } catch {
          // Silently skip if individual sample fails
        }
      }),
    ).then(() => {});
  }

  private startCrossfadeLoop(): void {
    if (this.fadeTimer !== null) return;
    this.fadeTimer = window.setInterval(() => {
      if (!this.ctx) return;
      for (const t of this.tracks.values()) {
        const diff = t.targetVol - t.curVol;
        if (Math.abs(diff) > 0.005) {
          t.curVol += diff * 0.14;
          t.gain.gain.setTargetAtTime(Math.max(0, t.curVol), this.ctx.currentTime, 0.04);
          if (t.curVol > 0.02 && t.el.paused && !this.muted && this.musicVol > 0.01) {
            t.el.play().catch(() => {});
          }
        } else if (t.targetVol === 0 && !t.el.paused) {
          t.curVol = 0;
          t.gain.gain.setValueAtTime(0, this.ctx.currentTime);
          t.el.pause();
        }
      }
    }, 60);
  }

  private ensureActiveTrackPlaying(): void {
    if (this.muted || this.musicVol <= 0.01) return;
    const targetKey: MusicKey = this.mood === 'solar' ? 'solar' : this.mood === 'ember' ? 'ember' : 'base';
    this.activeTrack = targetKey;
    for (const [key, t] of this.tracks.entries()) {
      t.targetVol = key === targetKey ? (this.mood === 'anticipation' ? 0.55 : this.mood === 'idle' ? 0.42 : 1.0) : 0;
      if (key === targetKey && t.el.paused) {
        t.el.play().catch(() => {});
      }
    }
  }

  private duck(level: number, restoreMs: number): void {
    this.duckLevel = level;
    this.applyGains();
    window.setTimeout(() => {
      this.duckLevel = 1.0;
      this.applyGains();
    }, restoreMs);
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    this.applyGains();
    if (m) {
      for (const t of this.tracks.values()) t.el.pause();
    } else {
      this.ensureActiveTrackPlaying();
    }
  }

  public setMusicVol(v: number): void {
    this.musicVol = Math.max(0, Math.min(1, v));
    this.applyGains();
    this.ensureActiveTrackPlaying();
  }

  public setSfxVol(v: number): void {
    this.sfxVol = Math.max(0, Math.min(1, v));
    this.applyGains();
  }

  public setMood(mood: MusicMood): void {
    if (this.mood === mood && this.activeTrack !== null) return;
    this.mood = mood;
    if (this.ctx) this.ensureActiveTrackPlaying();
  }

  private applyGains(): void {
    if (!this.masterGain || !this.musicBus || !this.sfxBus || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 1.0, now, 0.03);
    this.musicBus.gain.setTargetAtTime(this.musicVol * 0.58 * this.duckLevel, now, 0.09);
    this.sfxBus.gain.setTargetAtTime(this.sfxVol * 0.96, now, 0.02);
  }

  private playSample(
    key: SfxKey,
    opts?: { gain?: number; rate?: number; pan?: number; delay?: number },
  ): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const buf = this.buffers.get(key);
    if (!buf) return;

    const now = this.ctx.currentTime + (opts?.delay ?? 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts?.rate ?? 1.0;

    const g = this.ctx.createGain();
    g.gain.value = opts?.gain ?? 1.0;

    if (opts?.pan !== undefined && typeof this.ctx.createStereoPanner === 'function') {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, opts.pan));
      src.connect(g);
      g.connect(p);
      p.connect(this.sfxBus);
    } else {
      src.connect(g);
      g.connect(this.sfxBus);
    }
    src.start(now);
  }

  // Subtle stereo shimmer reinforcement layered lightly atop recorded samples
  private shimmer(freq: number, dur = 0.22, gain = 0.08, delay = 0): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.sfxBus);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  // ── Game Event SFX API ─────────────────────────────────────────────────────

  public uiClick(): void {
    this.unlock();
    this.playSample('ui_click', { gain: 0.72, rate: 0.96 + Math.random() * 0.08 });
  }

  public spinStart(): void {
    this.unlock();
    this.playSample('spin_start', { gain: 0.85, rate: 0.98 + Math.random() * 0.06 });
  }

  public reelLand(col: number): void {
    const pan = -0.68 + (col / 5) * 1.36;
    const key: SfxKey = col % 2 === 0 ? 'land_0' : 'land_1';
    this.playSample(key, { gain: 0.78, rate: 0.94 + col * 0.032 + Math.random() * 0.03, pan });
  }

  public scatterLand(count: number): void {
    const rate = 0.86 + Math.min(6, count) * 0.095;
    this.duck(0.55, 650);
    this.playSample('scatter', { gain: 1.05, rate });
    // Golden overtone ring
    this.shimmer(523.25 * rate, 0.55, 0.11, 0.02);
  }

  public winTumble(tumbleIdx: number, mult = 1): void {
    const pitchSteps = [1.0, 1.06, 1.12, 1.19, 1.26, 1.33, 1.41, 1.50];
    const rate = pitchSteps[Math.min(pitchSteps.length - 1, Math.max(0, tumbleIdx - 1))];
    this.duck(0.7, 500);
    this.playSample(mult >= 4 ? 'win_hit' : 'win_chime', { gain: 0.88, rate });
    if (mult >= 8) {
      this.playSample('coin_3', { gain: 0.72, rate: 1.05, delay: 0.07 });
    }
  }

  public shatter(): void {
    this.playSample('shatter', { gain: 0.86, rate: 0.92 + Math.random() * 0.18 });
  }

  public heatUpgrade(): void {
    this.playSample('heat_up', { gain: 0.72, rate: 0.98 + Math.random() * 0.14 });
  }

  public catalystShockwave(): void {
    this.duck(0.32, 1100);
    this.playSample('catalyst', { gain: 1.15, rate: 0.98 });
  }

  public orbZap(delay = 0): void {
    this.playSample('orb_zap', { gain: 0.86, rate: 0.95 + Math.random() * 0.24, delay });
  }

  public crucibleSlam(): void {
    this.duck(0.28, 900);
    this.playSample('crucible_slam', { gain: 1.25, rate: 0.96 });
  }

  public bonusCurtain(): void {
    this.duck(0.25, 1400);
    this.playSample('curtain', { gain: 1.18, rate: 0.98 });
  }

  public retriggerBell(): void {
    this.duck(0.35, 1200);
    this.playSample('retrigger', { gain: 1.1, rate: 1.02 });
  }

  public startBigWinLoop(): void {
    this.stopBigWinLoop(true);
    this.duck(0.22, 4800);
    this.playSample('fanfare', { gain: 1.2 });
    const coins: SfxKey[] = ['coin_1', 'coin_2', 'coin_3'];
    let i = 0;
    const tick = () => {
      this.playSample(coins[i % coins.length], {
        gain: 0.62,
        rate: 0.92 + Math.random() * 0.24,
        pan: (Math.random() - 0.5) * 1.1,
      });
      i++;
      this.coinTimer = window.setTimeout(tick, 145);
    };
    tick();
  }

  public stopBigWinLoop(silent = false): void {
    if (this.coinTimer !== null) {
      clearTimeout(this.coinTimer);
      this.coinTimer = null;
    }
    if (!silent) {
      this.duckLevel = 1.0;
      this.applyGains();
      this.playSample('crucible_slam', { gain: 0.85, rate: 1.1 });
    }
  }
}

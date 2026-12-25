/**
 * Chronos Foundry — Procedural Studio Web Audio Engine.
 * Zero external audio files (100% static, Stake Engine XSS compliant).
 * Generates adaptive horological soundtrack (Base / Anticipation / Ember / Solar)
 * plus rich layered SFX for reel drops, rising tumble chimes, heat forge bursts,
 * Catalyst shockwaves, Chronos Orb lightning arcs, scatter gongs, clockwork curtains,
 * and cascading big-win coin fanfare.
 */

export type MusicMood = 'idle' | 'base' | 'anticipation' | 'ember' | 'solar';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;

  public muted = false;
  public musicVol = 0.42;
  public sfxVol = 0.72;

  private mood: MusicMood = 'idle';
  private stepTimer: number | null = null;
  private beatStep = 0;
  private coinTimer: number | null = null;

  public unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.musicGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.applyGains();
      this.noiseBuf = this.buildNoiseBuffer();
      this.startSequencer();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    this.applyGains();
  }

  public setMusicVol(v: number): void {
    this.musicVol = Math.max(0, Math.min(1, v));
    this.applyGains();
  }

  public setSfxVol(v: number): void {
    this.sfxVol = Math.max(0, Math.min(1, v));
    this.applyGains();
  }

  public setMood(mood: MusicMood): void {
    this.mood = mood;
  }

  private applyGains(): void {
    if (!this.masterGain || !this.musicGain || !this.sfxGain || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.9, t, 0.03);
    this.musicGain.gain.setTargetAtTime(this.musicVol * 0.45, t, 0.08);
    this.sfxGain.gain.setTargetAtTime(this.sfxVol, t, 0.03);
  }

  private buildNoiseBuffer(): AudioBuffer {
    const ctx = this.ctx!;
    const len = ctx.sampleRate * 1.2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  private startSequencer(): void {
    if (this.stepTimer !== null) return;
    // Horological 16th-note pulse (~108 BPM base, feels crisp and clockwork-like)
    const tick = () => {
      if (this.ctx && this.ctx.state === 'running' && !this.muted && this.musicVol > 0.01) {
        this.playMusicStep(this.beatStep++);
      }
      const interval = this.mood === 'solar' ? 118 : this.mood === 'ember' ? 132 : this.mood === 'anticipation' ? 110 : 152;
      this.stepTimer = window.setTimeout(tick, interval);
    };
    tick();
  }

  private playMusicStep(step: number): void {
    if (!this.ctx || !this.musicGain) return;
    const now = this.ctx.currentTime;
    const s = step % 16;

    // D minor / Dorian alchemical scale frequencies
    const baseBass = [73.42, 73.42, 87.31, 65.41]; // D2, D2, F2, C2
    const arpBase = [293.66, 349.23, 440.0, 523.25, 587.33, 523.25, 440.0, 392.0];
    const arpBonus = [349.23, 440.0, 523.25, 659.25, 698.46, 587.33, 523.25, 440.0];
    const arpSolar = [440.0, 523.25, 659.25, 783.99, 880.0, 783.99, 659.25, 587.33];

    // Subtle brass escapement clockwork tick
    if (s % 2 === 0 || this.mood === 'anticipation' || this.mood === 'solar') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(s % 4 === 0 ? 1950 : 2850, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.025);
      g.gain.setValueAtTime(this.mood === 'idle' ? 0.03 : 0.065, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.032);
      osc.connect(g);
      g.connect(this.musicGain);
      osc.start(now);
      osc.stop(now + 0.035);
    }

    // Warm resonant sub-bass pulse on downbeats
    if (s % 4 === 0) {
      const barIdx = Math.floor(step / 16) % baseBass.length;
      const root = baseBass[barIdx] * (this.mood === 'solar' ? 1.122 : 1.0);
      const osc = this.ctx.createOscillator();
      const filt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = this.mood === 'ember' || this.mood === 'solar' ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(root, now);
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(this.mood === 'solar' ? 420 : this.mood === 'ember' ? 320 : 180, now);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(this.mood === 'idle' ? 0.14 : 0.28, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      osc.connect(filt);
      filt.connect(g);
      g.connect(this.musicGain);
      osc.start(now);
      osc.stop(now + 0.5);
    }

    // Timpani kick accent during Ember/Solar/Anticipation
    if ((this.mood === 'ember' || this.mood === 'solar') && (s === 0 || s === 6 || s === 10 || (this.mood === 'solar' && s === 14))) {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(118, now);
      o.frequency.exponentialRampToValueAtTime(42, now + 0.16);
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      o.connect(g); g.connect(this.musicGain);
      o.start(now); o.stop(now + 0.22);
    } else if (this.mood === 'anticipation' && s % 4 === 0) {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(100, now);
      o.frequency.exponentialRampToValueAtTime(44, now + 0.12);
      g.gain.setValueAtTime(0.45, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      o.connect(g); g.connect(this.musicGain);
      o.start(now); o.stop(now + 0.18);
    }

    // Delicate celesta/harp melodic arpeggio
    if (this.mood !== 'idle' && (s % 2 === 0 || this.mood === 'solar')) {
      const seq = this.mood === 'solar' ? arpSolar : this.mood === 'ember' ? arpBonus : arpBase;
      const freq = seq[(s + Math.floor(step / 16)) % seq.length];
      if (this.mood !== 'anticipation') {
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = this.mood === 'solar' ? 'triangle' : 'sine';
        o.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(this.mood === 'solar' ? 0.14 : 0.09, now + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0008, now + 0.34);
        o.connect(g); g.connect(this.musicGain);
        o.start(now); o.stop(now + 0.36);
      }
    }
  }

  private tone(freq: number, dur: number, type: OscillatorType = 'sine', gain = 0.2, slideTo?: number, delay = 0): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.sfxGain);
    o.start(t); o.stop(t + dur + 0.02);
  }

  private noise(dur: number, filterFreq: number, gain = 0.16, q = 1.2, delay = 0): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuf || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(filterFreq, t);
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.sfxGain);
    src.start(t); src.stop(t + dur + 0.02);
  }

  public uiClick(): void {
    this.unlock();
    this.tone(680, 0.045, 'triangle', 0.12, 420);
  }

  public spinStart(): void {
    this.unlock();
    this.noise(0.14, 700, 0.12, 0.8);
    this.tone(180, 0.12, 'sawtooth', 0.08, 360);
  }

  public reelLand(col: number): void {
    const base = 115 + col * 14;
    this.tone(base, 0.08, 'triangle', 0.22, 52);
    this.noise(0.05, 1100 + col * 180, 0.09, 2.2);
  }

  public scatterLand(count: number): void {
    // Escalating cathedral brass bell toll
    const notes = [392.0, 440.0, 523.25, 659.25, 783.99, 1046.5];
    const f = notes[Math.min(notes.length - 1, Math.max(0, count - 1))];
    this.tone(f, 0.55, 'triangle', 0.28);
    this.tone(f * 1.5, 0.45, 'sine', 0.16);
    this.tone(f * 2.0, 0.35, 'sine', 0.10);
  }

  public winTumble(tumbleIdx: number, mult = 1): void {
    const pent = [293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0];
    const base = pent[Math.min(pent.length - 1, Math.max(0, tumbleIdx - 1))];
    this.tone(base, 0.24, 'triangle', 0.22);
    this.tone(base * 1.25, 0.28, 'sine', 0.16, undefined, 0.04);
    this.tone(base * 1.5, 0.34, 'sine', mult >= 4 ? 0.22 : 0.12, undefined, 0.08);
    this.noise(0.11, 2400, 0.07, 1.5, 0.02);
  }

  public shatter(): void {
    this.noise(0.16, 3200, 0.16, 0.9);
    this.tone(420, 0.11, 'sawtooth', 0.06, 130);
  }

  public heatUpgrade(): void {
    this.tone(540, 0.08, 'sine', 0.08, 920);
  }

  public catalystShockwave(): void {
    this.tone(180, 0.55, 'sawtooth', 0.18, 980);
    this.tone(520, 0.48, 'sine', 0.22, 1480, 0.05);
    this.noise(0.45, 2100, 0.20, 2.4, 0.02);
    this.tone(88, 0.38, 'sine', 0.28, 38);
  }

  public orbZap(delay = 0): void {
    this.tone(920, 0.18, 'sawtooth', 0.11, 340, delay);
    this.tone(1320, 0.24, 'sine', 0.16, 660, delay + 0.02);
  }

  public crucibleSlam(): void {
    this.tone(92, 0.42, 'sine', 0.42, 32);
    this.tone(220, 0.28, 'sawtooth', 0.16, 68);
    this.noise(0.28, 950, 0.25, 0.8);
    this.tone(587.33, 0.65, 'triangle', 0.22, undefined, 0.04);
    this.tone(880.0, 0.72, 'sine', 0.18, undefined, 0.07);
  }

  public bonusCurtain(): void {
    // Heavy steam hiss + brass door slam + majestic chord
    this.noise(0.6, 1400, 0.22, 0.7);
    this.tone(72, 0.55, 'sine', 0.4, 28, 0.18);
    this.tone(293.66, 0.9, 'triangle', 0.24, undefined, 0.28);
    this.tone(440.0, 0.9, 'triangle', 0.18, undefined, 0.34);
    this.tone(587.33, 1.1, 'sine', 0.20, undefined, 0.40);
  }

  public retriggerBell(): void {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this.tone(f, 0.55, 'triangle', 0.24, undefined, i * 0.07);
    });
  }

  public startBigWinLoop(): void {
    this.stopBigWinLoop();
    let step = 0;
    this.tone(293.66, 0.65, 'sawtooth', 0.16);
    this.tone(440.0, 0.65, 'triangle', 0.20, undefined, 0.05);
    this.tone(587.33, 0.85, 'triangle', 0.24, undefined, 0.1);
    const loop = () => {
      const f = 1480 + (step % 7) * 140 + Math.random() * 80;
      this.tone(f, 0.07, 'sine', 0.08);
      step++;
      this.coinTimer = window.setTimeout(loop, 85);
    };
    loop();
  }

  public stopBigWinLoop(): void {
    if (this.coinTimer !== null) {
      clearTimeout(this.coinTimer);
      this.coinTimer = null;
    }
    this.tone(587.33, 0.5, 'triangle', 0.22);
    this.tone(880.0, 0.65, 'sine', 0.24, undefined, 0.04);
  }
}

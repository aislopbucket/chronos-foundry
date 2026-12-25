import {
  Board,
  cellCode,
  cellHeatMult,
  CellValue,
  COLS,
  HeatGrid,
  isOrb,
  ROWS,
  SymbolCode,
} from '../types/game';
import { createIdlePreviewBoard } from './localSim';

interface CellAnim {
  cell: CellValue;
  yOffset: number;     // normalized in cell heights (negative = above slot)
  vy: number;
  scaleX: number;
  scaleY: number;
  alpha: number;
  rot: number;
  winning: boolean;
  dim: boolean;
  shattering: boolean;
  shatterProg: number;
  flash: number;
  landed: boolean;
  delay: number;
  scatterPulse: number;
  orbPulse: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  gravity: number;
  kind: 'spark' | 'shard' | 'coin' | 'ring' | 'ember';
  rot: number;
  vrot: number;
}

interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  sub?: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

interface BeamArc {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  cx: number;
  cy: number;
  prog: number;
  color: string;
  val: number;
  done: boolean;
  onArrive?: () => void;
}

interface Shockwave {
  x: number;
  y: number;
  r: number;
  maxR: number;
  color: string;
  alpha: number;
  width: number;
}

interface AmbientEmber {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  hue: number;
  phase: number;
}

export interface BoardLayout {
  w: number;
  h: number;
  gridX: number;
  gridY: number;
  gridW: number;
  gridH: number;
  cellW: number;
  cellH: number;
  pad: number;
  crucibleX: number;
  crucibleY: number;
  compact: boolean;
}

const ALL_CODES: SymbolCode[] = ['H1', 'H2', 'H3', 'H4', 'L1', 'L2', 'L3', 'L4', 'L5', 'S', 'M', 'C'];

const HEAT_STYLES: Record<number, { bg: string; border: string; text: string; glow: string }> = {
  1: { bg: 'rgba(184, 96, 24, 0.16)', border: 'rgba(245, 168, 56, 0.58)', text: '', glow: 'rgba(245, 168, 56, 0.35)' },
  2: { bg: 'rgba(196, 86, 28, 0.34)', border: '#f08b36', text: '#ffd399', glow: 'rgba(240, 120, 42, 0.55)' },
  3: { bg: 'rgba(224, 120, 22, 0.42)', border: '#ffb238', text: '#ffe8a8', glow: 'rgba(255, 178, 56, 0.65)' },
  4: { bg: 'rgba(232, 168, 30, 0.48)', border: '#ffe066', text: '#fff7d1', glow: 'rgba(255, 220, 92, 0.72)' },
  5: { bg: 'rgba(245, 198, 66, 0.52)', border: '#fff0a6', text: '#ffffff', glow: 'rgba(255, 236, 148, 0.85)' },
  6: { bg: 'rgba(32, 190, 186, 0.46)', border: '#5cf5eb', text: '#e8ffff', glow: 'rgba(56, 242, 232, 0.80)' },
  7: { bg: 'rgba(56, 130, 242, 0.50)', border: '#8ec7ff', text: '#ffffff', glow: 'rgba(110, 185, 255, 0.88)' },
  8: { bg: 'rgba(255, 238, 178, 0.58)', border: '#ffffff', text: '#fffbe6', glow: 'rgba(255, 248, 200, 0.98)' },
};

export class FoundryRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private rafId: number | null = null;
  private lastTs = 0;
  private time = 0;

  private sprites = new Map<SymbolCode, HTMLImageElement>();
  private bgBase: HTMLImageElement | null = null;
  private bgBonus: HTMLImageElement | null = null;
  private loaded = false;

  public layout: BoardLayout = {
    w: 1280, h: 720, gridX: 280, gridY: 110, gridW: 720, gridH: 500,
    cellW: 120, cellH: 100, pad: 4, crucibleX: 640, crucibleY: 66, compact: false,
  };

  private cells: CellAnim[][] = [];
  private heat: HeatGrid = Array.from({ length: COLS }, () => Array(ROWS).fill(0));
  private visualHeatPulse: number[][] = Array.from({ length: COLS }, () => Array(ROWS).fill(0));

  private particles: Particle[] = [];
  private floatingTexts: FloatingText[] = [];
  private beams: BeamArc[] = [];
  private shockwaves: Shockwave[] = [];
  private embers: AmbientEmber[] = [];

  // Visual states
  private bonusMode: 'base' | 'ember' | 'solar' = 'base';
  private bonusBgMix = 0;
  private anteGlow = false;
  private globalMult = 0;
  private cruciblePulse = 0;
  private gearSpeed = 1.0;
  private gearAngle = 0;
  private anticipationCols = new Set<number>();
  private spinActive = false;
  private shakeMag = 0;
  private flashAlpha = 0;
  private flashColor = '#ffe9a8';
  private hitStopTimer = 0;
  private coinFountainActive = false;
  private onLandCol?: (col: number, scatterTotal: number) => void;
  private colLandNotified: boolean[] = Array(COLS).fill(false);

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D context');
    this.ctx = ctx;

    this.initAmbientEmbers();
    this.setBoardImmediate(createIdlePreviewBoard(), Array.from({ length: COLS }, () => Array(ROWS).fill(0)));
    this.resize();
    window.addEventListener('resize', this.handleResize);
  }

  public setOnColLand(fn: (col: number, scatterTotal: number) => void): void {
    this.onLandCol = fn;
  }

  public async loadAssets(onProgress?: (pct: number) => void): Promise<void> {
    const total = ALL_CODES.length + 2;
    let done = 0;
    const bump = () => {
      done++;
      onProgress?.(Math.min(100, Math.round((done / total) * 100)));
    };
    const loadImg = (src: string): Promise<HTMLImageElement> =>
      new Promise((resolve) => {
        const im = new Image();
        im.onload = () => { bump(); resolve(im); };
        im.onerror = () => { bump(); resolve(im); };
        im.src = src;
      });

    const [bgB, bgBo, ...syms] = await Promise.all([
      loadImg('./assets/bg_base.jpg'),
      loadImg('./assets/bg_bonus.jpg'),
      ...ALL_CODES.map((c) => loadImg(`./assets/${c}.png`)),
    ]);
    this.bgBase = bgB;
    this.bgBonus = bgBo;
    ALL_CODES.forEach((c, i) => this.sprites.set(c, syms[i]));
    this.loaded = true;
  }

  private initAmbientEmbers(): void {
    this.embers = [];
    for (let i = 0; i < 58; i++) {
      this.embers.push({
        x: Math.random(),
        y: Math.random(),
        vx: (Math.random() - 0.5) * 0.015,
        vy: -(0.025 + Math.random() * 0.065),
        size: 1.4 + Math.random() * 3.0,
        alpha: 0.25 + Math.random() * 0.65,
        hue: 26 + Math.random() * 26,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  private handleResize = () => this.resize();

  public resize(): void {
    const parent = this.canvas.parentElement;
    const cssW = parent ? parent.clientWidth : window.innerWidth;
    const cssH = parent ? parent.clientHeight : window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(cssW * dpr));
    this.canvas.height = Math.max(1, Math.floor(cssH * dpr));
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Reserve breathing room for top HUD + bottom control dock (scales down for Popout S/L!)
    const isTiny = cssH < 300 || cssW < 480;
    const topReserve = isTiny ? 34 : Math.min(92, Math.max(66, cssH * 0.125));
    const botReserve = isTiny ? 48 : Math.min(102, Math.max(76, cssH * 0.135));
    const sideReserve = isTiny ? 18 : Math.min(110, Math.max(20, cssW * 0.055));

    const availW = Math.max(180, cssW - sideReserve * 2);
    const availH = Math.max(120, cssH - topReserve - botReserve);

    // Ideal cell aspect ratio: slightly wide-square (1.14 : 1) matches flagship 6x5 slots
    const targetAspect = (COLS * 1.14) / ROWS;
    let gridW = availW;
    let gridH = gridW / targetAspect;
    if (gridH > availH) {
      gridH = availH;
      gridW = gridH * targetAspect;
    }

    const cellW = gridW / COLS;
    const cellH = gridH / ROWS;
    const gridX = (cssW - gridW) * 0.5;
    const gridY = topReserve + (availH - gridH) * 0.52;

    this.layout = {
      w: cssW,
      h: cssH,
      gridX,
      gridY,
      gridW,
      gridH,
      cellW,
      cellH,
      pad: Math.max(2, Math.min(6, cellW * 0.045)),
      crucibleX: cssW * 0.5,
      crucibleY: Math.max(isTiny ? 16 : 34, gridY - (isTiny ? 15 : 22)),
      compact: isTiny,
    };
  }

  public start(): void {
    if (this.rafId !== null) return;
    this.lastTs = performance.now();
    const loop = (ts: number) => {
      const rawDt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
      this.lastTs = ts;
      this.update(rawDt);
      this.draw();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.handleResize);
  }

  // ── Public choreography controls ───────────────────────────────────────────

  public setBonusMode(mode: 'base' | 'ember' | 'solar'): void {
    this.bonusMode = mode;
  }

  public setAnteGlow(active: boolean): void {
    this.anteGlow = active;
  }

  public setGlobalMult(mult: number, punch = false): void {
    this.globalMult = mult;
    if (punch) {
      this.cruciblePulse = 1.0;
      this.shockwaves.push({
        x: this.layout.crucibleX,
        y: this.layout.crucibleY,
        r: 12,
        maxR: Math.max(120, this.layout.cellW * 2.2),
        color: this.bonusMode === 'solar' ? '#fff2b0' : '#ffb845',
        alpha: 0.9,
        width: 5,
      });
    }
  }

  public setCoinFountain(active: boolean): void {
    this.coinFountainActive = active;
  }

  public addShake(mag: number): void {
    this.shakeMag = Math.max(this.shakeMag, mag);
  }

  public flashScreen(color = '#ffe9a8', alpha = 0.45): void {
    this.flashColor = color;
    this.flashAlpha = Math.max(this.flashAlpha, alpha);
  }

  public triggerHitStop(sec = 0.065): void {
    this.hitStopTimer = Math.max(this.hitStopTimer, sec);
  }

  public setHeat(heat: HeatGrid, upgradePositions?: [number, number, number][]): void {
    this.heat = heat.map((col) => [...col]);
    if (upgradePositions) {
      for (const [c, r, newH] of upgradePositions) {
        this.visualHeatPulse[c][r] = 1.0;
        const { x, y } = this.cellCenter(c, r);
        const st = HEAT_STYLES[newH] ?? HEAT_STYLES[1];
        this.spawnBurst(x, y, 7, st.border, 120, 'spark');
      }
    }
  }

  public setBoardImmediate(board: Board, heat: HeatGrid): void {
    this.heat = heat.map((c) => [...c]);
    this.cells = [];
    for (let c = 0; c < COLS; c++) {
      const col: CellAnim[] = [];
      for (let r = 0; r < ROWS; r++) {
        col.push({
          cell: board[c][r],
          yOffset: 0, vy: 0, scaleX: 1, scaleY: 1, alpha: 1, rot: 0,
          winning: false, dim: false, shattering: false, shatterProg: 0,
          flash: 0, landed: true, delay: 0, scatterPulse: 0, orbPulse: 0,
        });
      }
      this.cells.push(col);
    }
  }

  public dropOutBoard(speedScale = 1.0): void {
    this.spinActive = true;
    this.anticipationCols.clear();
    this.gearSpeed = 3.2;
    for (let c = 0; c < COLS; c++) {
      for (let r = 0; r < ROWS; r++) {
        const ca = this.cells[c]?.[r];
        if (!ca) continue;
        ca.winning = false;
        ca.dim = false;
        ca.landed = false;
        ca.delay = c * (0.025 / speedScale) + (ROWS - 1 - r) * (0.012 / speedScale);
        ca.vy = 2.5 * speedScale;
        ca.shattering = false;
      }
    }
  }

  public revealBoard(board: Board, heat: HeatGrid, isBonus: boolean, speedScale = 1.0): number {
    this.heat = heat.map((c) => [...c]);
    this.spinActive = true;
    this.anticipationCols.clear();
    this.colLandNotified = Array(COLS).fill(false);

    // Detect anticipation tease: if columns 0..k already contain >= 3 scatters (or 2 in bonus)
    const threshold = isBonus ? 2 : 3;
    let scSoFar = 0;
    let extraDelay = 0;
    let maxTotalTime = 0;
    const newCells: CellAnim[][] = [];

    for (let c = 0; c < COLS; c++) {
      const colAnticipate = scSoFar >= threshold;
      if (colAnticipate) {
        this.anticipationCols.add(c);
        extraDelay += 0.34 / speedScale;
      }
      const colArr: CellAnim[] = [];
      let colDelayBase = c * (0.072 / speedScale) + extraDelay;
      for (let r = 0; r < ROWS; r++) {
        const cell = board[c][r];
        const delay = colDelayBase + (ROWS - 1 - r) * (0.022 / speedScale);
        const startOffset = -(ROWS + 1.4 + (ROWS - 1 - r) * 0.45);
        colArr.push({
          cell,
          yOffset: startOffset,
          vy: 0,
          scaleX: 1,
          scaleY: 1,
          alpha: 1,
          rot: 0,
          winning: false,
          dim: false,
          shattering: false,
          shatterProg: 0,
          flash: 0,
          landed: false,
          delay,
          scatterPulse: 0,
          orbPulse: 0,
        });
        maxTotalTime = Math.max(maxTotalTime, delay + 0.38 / speedScale);
      }
      // Count scatters in this column for next column anticipation
      for (let r = 0; r < ROWS; r++) {
        if (cellCode(board[c][r]) === 'S') scSoFar++;
      }
      newCells.push(colArr);
    }

    this.cells = newCells;
    this.gearSpeed = this.anticipationCols.size > 0 ? 4.2 : 2.6;
    return maxTotalTime * 1000;
  }

  public highlightWinners(
    positions: [number, number][],
    popups: { sym: string; count: number; x: number; y: number; text: string; sub?: string }[],
  ): void {
    const winSet = new Set(positions.map(([c, r]) => `${c},${r}`));
    for (let c = 0; c < COLS; c++) {
      for (let r = 0; r < ROWS; r++) {
        const ca = this.cells[c][r];
        const isW = winSet.has(`${c},${r}`);
        ca.winning = isW;
        ca.dim = !isW;
        if (isW) {
          ca.flash = 1.0;
          ca.scaleX = 1.16;
          ca.scaleY = 1.16;
        }
      }
    }
    for (const p of popups) {
      this.floatingTexts.push({
        x: p.x,
        y: p.y,
        vy: -44,
        text: p.text,
        sub: p.sub,
        color: '#ffe89a',
        life: 0,
        maxLife: 1.25,
        scale: 1.18,
      });
    }
    this.gearSpeed = Math.max(this.gearSpeed, 3.0);
  }

  public shatterWinners(positions: [number, number][]): void {
    const colorMap: Record<string, string> = {
      H1: '#ff525e', H2: '#ffb845', H3: '#4a98ff', H4: '#32e698',
      L1: '#ff4252', L2: '#ffaa2b', L3: '#2fe696', L4: '#4da3ff', L5: '#f4eedf',
      C: '#42fff2',
    };
    for (const [c, r] of positions) {
      const ca = this.cells[c]?.[r];
      if (!ca) continue;
      ca.shattering = true;
      ca.shatterProg = 0;
      const { x, y } = this.cellCenter(c, r);
      const col = colorMap[cellCode(ca.cell)] ?? '#ffca58';
      this.spawnBurst(x, y, 16, col, 210, 'shard');
      this.spawnBurst(x, y, 8, '#ffe79e', 165, 'spark');
      this.shockwaves.push({
        x, y, r: 8, maxR: this.layout.cellW * 0.65, color: col, alpha: 0.72, width: 3,
      });
    }
    this.addShake(Math.min(12, 3.5 + positions.length * 0.35));
  }

  public applyRefill(newBoard: Board, spawned: CellValue[][], speedScale = 1.0): number {
    let maxTime = 0;
    const next: CellAnim[][] = [];
    for (let c = 0; c < COLS; c++) {
      const col: CellAnim[] = [];
      const survivors: CellAnim[] = [];
      for (let r = 0; r < ROWS; r++) {
        const ca = this.cells[c][r];
        ca.dim = false;
        ca.winning = false;
        if (!ca.shattering) survivors.push(ca);
      }
      const missing = ROWS - survivors.length;
      // Place spawned symbols on top (matching spawned[c])
      for (let r = 0; r < missing; r++) {
        const cell = newBoard[c][r];
        const delay = c * (0.025 / speedScale) + (missing - r) * (0.02 / speedScale);
        col.push({
          cell,
          yOffset: -(missing + 0.9),
          vy: 0, scaleX: 1, scaleY: 1, alpha: 1, rot: 0,
          winning: false, dim: false, shattering: false, shatterProg: 0,
          flash: 0, landed: false, delay, scatterPulse: 0, orbPulse: 0,
        });
        maxTime = Math.max(maxTime, delay + 0.32 / speedScale);
      }
      // Drop surviving symbols down smoothly from their old row position
      for (let i = 0; i < survivors.length; i++) {
        const targetR = missing + i;
        // Find old row
        let oldR = targetR;
        for (let rr = 0; rr < ROWS; rr++) {
          if (this.cells[c][rr] === survivors[i]) { oldR = rr; break; }
        }
        const s = survivors[i];
        s.cell = newBoard[c][targetR];
        if (oldR < targetR) {
          s.yOffset = oldR - targetR;
          s.vy = 0;
          s.landed = false;
          s.delay = c * (0.015 / speedScale);
          maxTime = Math.max(maxTime, s.delay + 0.28 / speedScale);
        } else {
          s.yOffset = 0;
          s.landed = true;
        }
        col.push(s);
      }
      next.push(col);
    }
    this.cells = next;
    return maxTime * 1000;
  }

  public clearHighlights(): void {
    for (let c = 0; c < COLS; c++) {
      for (let r = 0; r < ROWS; r++) {
        const ca = this.cells[c]?.[r];
        if (!ca) continue;
        ca.winning = false;
        ca.dim = false;
      }
    }
    this.anticipationCols.clear();
    this.spinActive = false;
    this.gearSpeed = this.bonusMode === 'solar' ? 2.1 : this.bonusMode === 'ember' ? 1.55 : 0.85;
  }

  public triggerCatalystFX(positions: [number, number][]): void {
    for (const [c, r] of positions) {
      const { x, y } = this.cellCenter(c, r);
      this.shockwaves.push({
        x, y, r: 10, maxR: Math.max(this.layout.gridW, this.layout.gridH) * 0.95,
        color: '#46fff2', alpha: 0.95, width: 7,
      });
      this.shockwaves.push({
        x, y, r: 4, maxR: Math.max(this.layout.gridW, this.layout.gridH) * 0.72,
        color: '#ffe896', alpha: 0.8, width: 3.5,
      });
      this.spawnBurst(x, y, 28, '#46fff2', 280, 'spark');
      this.flashScreen('#46fff2', 0.22);
      this.addShake(11);
      this.triggerHitStop(0.06);
      this.floatingTexts.push({
        x, y: y - 10, vy: -36, text: 'CATALYST +1', sub: 'ALL MARKED CELLS',
        color: '#7efff7', life: 0, maxLife: 1.35, scale: 1.25,
      });
    }
  }

  public fireOrbBeams(
    orbs: { pos: [number, number]; val: number }[],
    onEachArrive: (val: number) => void,
    onAllDone: () => void,
  ): void {
    if (orbs.length === 0) { onAllDone(); return; }
    let remaining = orbs.length;
    const tx = this.layout.crucibleX;
    const ty = this.layout.crucibleY;

    orbs.forEach((o, i) => {
      const [c, r] = o.pos;
      const ca = this.cells[c]?.[r];
      if (ca) ca.orbPulse = 1.0;
      const { x: sx, y: sy } = this.cellCenter(c, r);
      const bend = (sx < tx ? -1 : 1) * (50 + i * 24);
      const color = o.val >= 100 ? '#fff4b5' : o.val >= 25 ? '#ff7d3b' : '#ffc84a';
      window.setTimeout(() => {
        this.spawnBurst(sx, sy, 14, color, 175, 'spark');
        this.beams.push({
          sx, sy, tx, ty,
          cx: (sx + tx) * 0.5 + bend,
          cy: Math.min(sy, ty) - 40,
          prog: 0, color, val: o.val, done: false,
          onArrive: () => {
            onEachArrive(o.val);
            this.cruciblePulse = 1.0;
            this.spawnBurst(tx, ty, 18, color, 200, 'spark');
            this.shockwaves.push({
              x: tx, y: ty, r: 8, maxR: 110, color, alpha: 0.9, width: 4,
            });
            this.addShake(6);
            remaining--;
            if (remaining <= 0) {
              this.triggerHitStop(0.055);
              this.flashScreen('#ffdb7d', 0.25);
              onAllDone();
            }
          },
        });
      }, i * 160);
    });
  }

  public pulseScatters(positions: [number, number][]): void {
    for (const [c, r] of positions) {
      const ca = this.cells[c]?.[r];
      if (ca) ca.scatterPulse = 1.0;
      const { x, y } = this.cellCenter(c, r);
      this.shockwaves.push({ x, y, r: 10, maxR: this.layout.cellW * 1.15, color: '#ffdd6b', alpha: 0.95, width: 5 });
      this.spawnBurst(x, y, 22, '#ffcf5c', 220, 'spark');
    }
    this.addShake(9);
  }

  public cellCenter(c: number, r: number): { x: number; y: number } {
    const L = this.layout;
    return {
      x: L.gridX + c * L.cellW + L.cellW * 0.5,
      y: L.gridY + r * L.cellH + L.cellH * 0.5,
    };
  }

  private spawnBurst(x: number, y: number, count: number, color: string, speed: number, kind: Particle['kind']): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.35 + Math.random() * 0.85);
      this.particles.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - (kind === 'shard' ? 60 : 20),
        life: 0,
        maxLife: 0.42 + Math.random() * 0.48,
        size: kind === 'shard' ? 3.5 + Math.random() * 6 : 2 + Math.random() * 3.5,
        color,
        gravity: kind === 'shard' ? 480 : 140,
        kind,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 14,
      });
    }
  }

  // ── Simulation Update ──────────────────────────────────────────────────────

  private update(dt: number): void {
    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
      return;
    }

    this.time += dt;
    const targetBg = this.bonusMode === 'base' ? 0 : 1;
    this.bonusBgMix += (targetBg - this.bonusBgMix) * Math.min(1, dt * 2.2);

    const targetGear = this.spinActive
      ? (this.anticipationCols.size > 0 ? 4.4 : 2.5)
      : (this.bonusMode === 'solar' ? 2.1 : this.bonusMode === 'ember' ? 1.45 : 0.72);
    this.gearSpeed += (targetGear - this.gearSpeed) * Math.min(1, dt * 3.5);
    this.gearAngle += dt * this.gearSpeed * 0.35;

    this.shakeMag = Math.max(0, this.shakeMag - dt * 26);
    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.45);
    this.cruciblePulse = Math.max(0, this.cruciblePulse - dt * 2.6);

    // Ambient embers
    for (const e of this.embers) {
      const mult = this.bonusMode === 'solar' ? 2.1 : this.bonusMode === 'ember' ? 1.55 : 1.0;
      e.x += (e.vx + Math.sin(this.time * 1.4 + e.phase) * 0.008) * dt;
      e.y += e.vy * mult * dt;
      if (e.y < -0.05) { e.y = 1.06; e.x = Math.random(); }
      if (e.x < -0.04) e.x = 1.04;
      if (e.x > 1.04) e.x = -0.04;
    }

    // Coin fountain for Big/Mega/Epic wins
    if (this.coinFountainActive && this.particles.length < 360) {
      const L = this.layout;
      for (let i = 0; i < 3; i++) {
        this.particles.push({
          x: L.w * (0.28 + Math.random() * 0.44),
          y: L.h * 0.96,
          vx: (Math.random() - 0.5) * 420,
          vy: -(480 + Math.random() * 340),
          life: 0, maxLife: 2.2 + Math.random() * 0.8,
          size: 7 + Math.random() * 6,
          color: Math.random() > 0.3 ? '#f7c954' : '#ffeaa0',
          gravity: 560, kind: 'coin',
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 12,
        });
      }
    }

    // Update heat upgrade pulse decay
    for (let c = 0; c < COLS; c++) {
      for (let r = 0; r < ROWS; r++) {
        this.visualHeatPulse[c][r] = Math.max(0, this.visualHeatPulse[c][r] - dt * 2.2);
      }
    }

    // Cell drop & spring-bounce physics
    let scCountSoFar = 0;
    for (let c = 0; c < COLS; c++) {
      let colAllLanded = true;
      let colHasScatter = false;
      for (let r = 0; r < ROWS; r++) {
        const ca = this.cells[c]?.[r];
        if (!ca) continue;

        ca.flash = Math.max(0, ca.flash - dt * 3.0);
        ca.scatterPulse = Math.max(0, ca.scatterPulse - dt * 1.4);
        ca.orbPulse = Math.max(0, ca.orbPulse - dt * 1.8);
        ca.scaleX += (1 - ca.scaleX) * Math.min(1, dt * 12);
        ca.scaleY += (1 - ca.scaleY) * Math.min(1, dt * 12);

        if (ca.shattering) {
          ca.shatterProg = Math.min(1, ca.shatterProg + dt * 4.4);
          ca.alpha = Math.max(0, 1 - ca.shatterProg);
          ca.scaleX = 1 - ca.shatterProg * 0.65;
          ca.scaleY = 1 - ca.shatterProg * 0.65;
          continue;
        }

        if (ca.delay > 0) {
          ca.delay -= dt;
          colAllLanded = false;
          continue;
        }

        if (!ca.landed) {
          const grav = this.spinActive && this.anticipationCols.has(c) ? 26 : 38;
          ca.vy += grav * dt;
          ca.yOffset += ca.vy * dt;
          if (ca.yOffset >= 0) {
            ca.yOffset = 0;
            ca.vy = 0;
            ca.landed = true;
            // Tactile landing squash-and-stretch
            ca.scaleX = 1.13;
            ca.scaleY = 0.86;
            const { x, y } = this.cellCenter(c, r);
            if (cellCode(ca.cell) === 'S') {
              colHasScatter = true;
              ca.scatterPulse = 1.0;
              this.spawnBurst(x, y, 12, '#ffdb6e', 140, 'spark');
            } else if (cellCode(ca.cell) === 'M') {
              ca.orbPulse = 0.85;
              this.spawnBurst(x, y, 8, '#ffaa44', 110, 'spark');
            } else if (cellCode(ca.cell) === 'C') {
              this.spawnBurst(x, y, 10, '#46fff2', 130, 'spark');
            }
          } else {
            colAllLanded = false;
          }
        }
      }
      if (colAllLanded && !this.colLandNotified[c]) {
        this.colLandNotified[c] = true;
        if (colHasScatter) {
          for (let r = 0; r < ROWS; r++) if (cellCode(this.cells[c][r].cell) === 'S') scCountSoFar++;
        }
        this.onLandCol?.(c, scCountSoFar);
      }
    }

    // Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) { this.particles.splice(i, 1); continue; }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
    }

    // Shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.r += (s.maxR - s.r) * Math.min(1, dt * 6.5) + dt * 110;
      s.alpha -= dt * 1.45;
      if (s.alpha <= 0 || s.r >= s.maxR) this.shockwaves.splice(i, 1);
    }

    // Floating win texts
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life += dt;
      if (ft.life >= ft.maxLife) { this.floatingTexts.splice(i, 1); continue; }
      ft.y += ft.vy * dt;
      ft.vy *= 0.94;
      ft.scale += (1 - ft.scale) * Math.min(1, dt * 8);
    }

    // Multiplier lightning beams
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.prog += dt * 3.1;
      if (b.prog >= 1 && !b.done) {
        b.done = true;
        b.onArrive?.();
      }
      if (b.prog >= 1.35) this.beams.splice(i, 1);
    }
  }

  // ── Rendering Pipeline ─────────────────────────────────────────────────────

  private draw(): void {
    const ctx = this.ctx;
    const L = this.layout;
    ctx.save();

    // Camera shake
    if (this.shakeMag > 0.1) {
      ctx.translate((Math.random() - 0.5) * this.shakeMag * 2, (Math.random() - 0.5) * this.shakeMag * 2);
    }

    // 1. Background crossfade (cover fit with subtle breathing drift)
    this.drawBackground(ctx, L);

    // 2. Procedural giant rotating astronomical brass gears behind the frame
    this.drawClockworkGears(ctx, L);

    // 3. Ambient furnace light cones & rising embers (rear layer)
    this.drawAmbientEmbers(ctx, L);

    // 4. Ornate antique brass 6x5 reel frame + side pressure pipes + dark interior
    this.drawReelFrame(ctx, L);

    // 5. Tempered Cell Heat Layer (30 glowing cells!)
    this.drawHeatCells(ctx, L);

    // 6. Anticipation spotlight columns (behind falling symbols)
    this.drawAnticipationBeams(ctx, L);

    // 7. Clipped symbols layer
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(L.gridX - 2, L.gridY - 2, L.gridW + 4, L.gridH + 4, L.compact ? 8 : 14);
    ctx.clip();
    this.drawSymbols(ctx, L);
    ctx.restore();

    // 8. Crown-mounted Multiplier Crucible
    this.drawCrucible(ctx, L);

    // 9. Shockwaves, Bezier Orb Lightning Beams, Particles, Floating Texts
    this.drawShockwaves(ctx);
    this.drawBeams(ctx);
    this.drawParticles(ctx);
    this.drawFloatingTexts(ctx);

    // 10. Screen impact flash
    if (this.flashAlpha > 0.005) {
      ctx.fillStyle = this.flashColor;
      ctx.globalAlpha = this.flashAlpha;
      ctx.fillRect(0, 0, L.w, L.h);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  private drawCoverImage(ctx: CanvasRenderingContext2D, img: HTMLImageElement, L: BoardLayout, alpha: number): void {
    if (!img.complete || img.naturalWidth === 0 || alpha <= 0.005) return;
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const drift = 1.035 + Math.sin(this.time * 0.16) * 0.015;
    const scale = Math.max(L.w / iw, L.h / ih) * drift;
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = (L.w - dw) * 0.5 + Math.sin(this.time * 0.12) * 10;
    const dy = (L.h - dh) * 0.5 + Math.cos(this.time * 0.10) * 6;
    ctx.globalAlpha = alpha;
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.globalAlpha = 1;
  }

  private drawBackground(ctx: CanvasRenderingContext2D, L: BoardLayout): void {
    ctx.fillStyle = '#0f0a07';
    ctx.fillRect(0, 0, L.w, L.h);
    if (this.bgBase) this.drawCoverImage(ctx, this.bgBase, L, 1 - this.bonusBgMix * 0.9);
    if (this.bgBonus && this.bonusBgMix > 0.005) {
      this.drawCoverImage(ctx, this.bgBonus, L, this.bonusBgMix);
    }

    // Subtle atmospheric vignette so foreground brass frame pops unmistakably
    const vg = ctx.createRadialGradient(
      L.w * 0.5, L.h * 0.48, Math.min(L.w, L.h) * 0.18,
      L.w * 0.5, L.h * 0.5, Math.max(L.w, L.h) * 0.78,
    );
    if (this.bonusMode === 'solar') {
      vg.addColorStop(0, 'rgba(30, 14, 4, 0.18)');
      vg.addColorStop(1, 'rgba(18, 6, 2, 0.72)');
    } else if (this.bonusMode === 'ember') {
      vg.addColorStop(0, 'rgba(22, 10, 4, 0.25)');
      vg.addColorStop(1, 'rgba(12, 5, 2, 0.76)');
    } else {
      vg.addColorStop(0, 'rgba(14, 9, 6, 0.30)');
      vg.addColorStop(1, 'rgba(8, 5, 3, 0.78)');
    }
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, L.w, L.h);

    // Extra subtle solar eclipse halo behind the top crucible in Solar Spins
    if (this.bonusMode === 'solar') {
      const sg = ctx.createRadialGradient(L.crucibleX, L.gridY, 10, L.crucibleX, L.gridY, L.gridW * 0.78);
      sg.addColorStop(0, 'rgba(255, 210, 92, 0.28)');
      sg.addColorStop(0.5, 'rgba(255, 118, 28, 0.12)');
      sg.addColorStop(1, 'rgba(255, 118, 28, 0)');
      ctx.fillStyle = sg;
      ctx.fillRect(0, 0, L.w, L.h);
    }
  }

  private drawGear(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, teeth: number, angle: number, color: string, alpha: number): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;

    // Outer toothed silhouette
    ctx.beginPath();
    const innerR = r * 0.87;
    for (let i = 0; i < teeth; i++) {
      const a0 = (i / teeth) * Math.PI * 2;
      const step = (1 / teeth) * Math.PI * 2;
      ctx.lineTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
      ctx.lineTo(Math.cos(a0 + step * 0.14) * r, Math.sin(a0 + step * 0.14) * r);
      ctx.lineTo(Math.cos(a0 + step * 0.44) * r, Math.sin(a0 + step * 0.44) * r);
      ctx.lineTo(Math.cos(a0 + step * 0.58) * innerR, Math.sin(a0 + step * 0.58) * innerR);
    }
    ctx.closePath();
    ctx.lineWidth = Math.max(2, r * 0.045);
    ctx.stroke();

    // Inner ring & spokes
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.68, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1.5, r * 0.032);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2);
    ctx.stroke();

    const spokes = Math.max(4, Math.floor(teeth / 3));
    for (let s = 0; s < spokes; s++) {
      const a = (s / spokes) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r * 0.22, Math.sin(a) * r * 0.22);
      ctx.lineTo(Math.cos(a) * r * 0.68, Math.sin(a) * r * 0.68);
      ctx.lineWidth = Math.max(2, r * 0.04);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawClockworkGears(ctx: CanvasRenderingContext2D, L: BoardLayout): void {
    const col = this.bonusMode === 'solar' ? '#ffca5e' : this.bonusMode === 'ember' ? '#e6943a' : '#b88c42';
    const a = this.bonusMode === 'base' ? 0.14 : 0.22;
    this.drawGear(ctx, L.gridX - L.cellW * 0.45, L.gridY + L.gridH * 0.22, L.gridH * 0.48, 16, this.gearAngle, col, a);
    this.drawGear(ctx, L.gridX + L.gridW + L.cellW * 0.42, L.gridY + L.gridH * 0.72, L.gridH * 0.56, 18, -this.gearAngle * 0.85, col, a);
    this.drawGear(ctx, L.gridX + L.gridW + L.cellW * 0.2, L.gridY - L.cellH * 0.1, L.gridH * 0.26, 12, this.gearAngle * 1.4, col, a * 0.8);
    this.drawGear(ctx, L.gridX - L.cellW * 0.25, L.gridY + L.gridH * 0.88, L.gridH * 0.28, 12, -this.gearAngle * 1.3, col, a * 0.8);
  }

  private drawAmbientEmbers(ctx: CanvasRenderingContext2D, L: BoardLayout): void {
    ctx.save();
    for (const e of this.embers) {
      const ex = e.x * L.w;
      const ey = e.y * L.h;
      const glow = e.alpha * (0.65 + 0.35 * Math.sin(this.time * 4.5 + e.phase));
      ctx.fillStyle = this.bonusMode === 'solar'
        ? `hsla(${e.hue + 14}, 100%, 78%, ${glow})`
        : `hsla(${e.hue}, 96%, 62%, ${glow})`;
      ctx.beginPath();
      ctx.arc(ex, ey, e.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawReelFrame(ctx: CanvasRenderingContext2D, L: BoardLayout): void {
    const fw = L.compact ? 8 : 16;
    const fx = L.gridX - fw;
    const fy = L.gridY - fw;
    const fW = L.gridW + fw * 2;
    const fH = L.gridH + fw * 2;
    const rad = L.compact ? 10 : 18;

    // Outer grounded drop shadow + furnace aura
    ctx.save();
    ctx.shadowColor = this.anteGlow
      ? 'rgba(245, 130, 38, 0.58)'
      : this.bonusMode === 'solar'
        ? 'rgba(255, 200, 72, 0.55)'
        : this.bonusMode === 'ember'
          ? 'rgba(240, 96, 30, 0.48)'
          : 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = L.compact ? 14 : 38;
    ctx.shadowOffsetY = 8;

    // Brushed antique brass outer bezel gradient
    const brass = ctx.createLinearGradient(fx, fy, fx + fW, fy + fH);
    if (this.bonusMode === 'solar') {
      brass.addColorStop(0, '#ffe38c');
      brass.addColorStop(0.28, '#c98e2c');
      brass.addColorStop(0.55, '#fff0b2');
      brass.addColorStop(0.82, '#996018');
      brass.addColorStop(1, '#f5c654');
    } else if (this.bonusMode === 'ember') {
      brass.addColorStop(0, '#f2ba5a');
      brass.addColorStop(0.3, '#8f4818');
      brass.addColorStop(0.6, '#e08b36');
      brass.addColorStop(1, '#612a0c');
    } else {
      brass.addColorStop(0, '#e3be6c');
      brass.addColorStop(0.25, '#6b4c1e');
      brass.addColorStop(0.5, '#c79a44');
      brass.addColorStop(0.75, '#4c3413');
      brass.addColorStop(1, '#b88936');
    }
    ctx.fillStyle = brass;
    ctx.beginPath();
    ctx.roundRect(fx, fy, fW, fH, rad);
    ctx.fill();
    ctx.restore();

    // Inner dark recessed bezel
    ctx.fillStyle = '#140c07';
    ctx.beginPath();
    ctx.roundRect(L.gridX - 4, L.gridY - 4, L.gridW + 8, L.gridH + 8, Math.max(6, rad - 5));
    ctx.fill();

    // Fine gold inner hairline trim
    ctx.strokeStyle = 'rgba(245, 200, 108, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(L.gridX - 3, L.gridY - 3, L.gridW + 6, L.gridH + 6, Math.max(6, rad - 5));
    ctx.stroke();

    // Side heat-pressure pipes (on non-tiny layouts!)
    if (!L.compact) {
      let totalHeat = 0;
      for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) totalHeat += this.heat[c]?.[r] ?? 0;
      const fillFrac = Math.min(1, totalHeat / 45);
      for (const side of [-1, 1]) {
        const px = side === -1 ? fx - 12 : fx + fW + 4;
        const py = L.gridY + L.gridH * 0.14;
        const pw = 8;
        const ph = L.gridH * 0.72;
        ctx.fillStyle = '#1f140d';
        ctx.strokeStyle = '#9c7230';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(px, py, pw, ph, 4);
        ctx.fill();
        ctx.stroke();

        const fh = Math.max(4, ph * (0.08 + fillFrac * 0.92));
        const mg = ctx.createLinearGradient(px, py + ph - fh, px, py + ph);
        mg.addColorStop(0, fillFrac > 0.65 ? '#fff2b0' : '#ffb845');
        mg.addColorStop(1, '#d44b19');
        ctx.fillStyle = mg;
        ctx.beginPath();
        ctx.roundRect(px + 1.5, py + ph - fh + 1, pw - 3, fh - 2, 3);
        ctx.fill();
      }
    }

    // Brass rivets along frame corners & midpoints
    if (!L.compact) {
      const rivets: [number, number][] = [
        [fx + 8, fy + 8], [fx + fW - 8, fy + 8],
        [fx + 8, fy + fH - 8], [fx + fW - 8, fy + fH - 8],
        [fx + 8, fy + fH * 0.5], [fx + fW - 8, fy + fH * 0.5],
        [fx + fW * 0.25, fy + 8], [fx + fW * 0.75, fy + 8],
        [fx + fW * 0.25, fy + fH - 8], [fx + fW * 0.75, fy + fH - 8],
      ];
      for (const [rx, ry] of rivets) {
        const rg = ctx.createRadialGradient(rx - 1.5, ry - 1.5, 0.5, rx, ry, 4.5);
        rg.addColorStop(0, '#fff2ba');
        rg.addColorStop(0.6, '#b8862d');
        rg.addColorStop(1, '#3b2409');
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(rx, ry, 4.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawHeatCells(ctx: CanvasRenderingContext2D, L: BoardLayout): void {
    for (let c = 0; c < COLS; c++) {
      for (let r = 0; r < ROWS; r++) {
        const x = L.gridX + c * L.cellW + L.pad * 0.55;
        const y = L.gridY + r * L.cellH + L.pad * 0.55;
        const cw = L.cellW - L.pad * 1.1;
        const ch = L.cellH - L.pad * 1.1;
        const lvl = this.heat[c]?.[r] ?? 0;
        const pulse = this.visualHeatPulse[c]?.[r] ?? 0;
        const rad = Math.max(4, Math.min(10, cw * 0.08));

        // Base recessed obsidian slate cell
        ctx.fillStyle = (c + r) % 2 === 0 ? 'rgba(28, 19, 13, 0.90)' : 'rgba(23, 15, 10, 0.92)';
        ctx.beginPath();
        ctx.roundRect(x, y, cw, ch, rad);
        ctx.fill();

        if (lvl >= 1) {
          const st = HEAT_STYLES[Math.min(8, lvl)] ?? HEAT_STYLES[1];
          const liveGlow = 0.72 + 0.28 * Math.sin(this.time * (3.2 + lvl * 0.45) + c * 1.1 + r * 0.7);
          ctx.save();
          if (lvl >= 2 || pulse > 0.05) {
            ctx.shadowColor = st.glow;
            ctx.shadowBlur = (8 + lvl * 2.4) * liveGlow + pulse * 18;
          }
          ctx.fillStyle = st.bg;
          ctx.strokeStyle = st.border;
          ctx.lineWidth = lvl === 1 ? 1.5 : 2 + pulse * 2.2;
          if (lvl === 1) ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.roundRect(x + 1, y + 1, cw - 2, ch - 2, rad);
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);

          // Live rising molten shimmer wave inside heated cells (4x+)
          if (lvl >= 3) {
            ctx.clip();
            const wavePos = ((this.time * (0.45 + lvl * 0.07) + c * 0.23 + r * 0.17) % 1.4) - 0.2;
            const wy = y + ch * (1 - wavePos);
            const wg = ctx.createLinearGradient(x, wy - ch * 0.22, x, wy + ch * 0.22);
            wg.addColorStop(0, 'rgba(255,255,255,0)');
            wg.addColorStop(0.5, lvl >= 6 ? 'rgba(130,255,250,0.22)' : 'rgba(255,228,132,0.22)');
            wg.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = wg;
            ctx.fillRect(x, wy - ch * 0.22, cw, ch * 0.44);
          }
          ctx.restore();

          // Heat upgrade radial burst stamp
          if (pulse > 0.05) {
            ctx.save();
            ctx.globalAlpha = pulse * 0.55;
            ctx.strokeStyle = '#fff6cf';
            ctx.lineWidth = 3 * pulse;
            ctx.beginPath();
            ctx.roundRect(x - pulse * 4, y - pulse * 4, cw + pulse * 8, ch + pulse * 8, rad + 2);
            ctx.stroke();
            ctx.restore();
          }

          // Numeric heat multiplier badge (top-left corner keeps bottom-center clear for SCATTER label)
          if (lvl >= 2) {
            const mult = cellHeatMult(lvl);
            const label = `${mult}×`;
            const fs = Math.max(10, Math.min(18, Math.floor(ch * 0.20)));
            ctx.save();
            ctx.font = `800 ${fs}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.lineWidth = 3.5;
            ctx.strokeStyle = 'rgba(10, 5, 2, 0.90)';
            ctx.strokeText(label, x + 5, y + 4);
            ctx.fillStyle = st.text;
            ctx.fillText(label, x + 5, y + 4);
            ctx.restore();
          }
        } else {
          ctx.strokeStyle = 'rgba(204, 156, 78, 0.09)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(x, y, cw, ch, rad);
          ctx.stroke();
        }
      }
    }
  }

  private drawAnticipationBeams(ctx: CanvasRenderingContext2D, L: BoardLayout): void {
    if (this.anticipationCols.size === 0 || !this.spinActive) return;
    const pulse = 0.7 + 0.3 * Math.sin(this.time * 18);
    for (const c of this.anticipationCols) {
      if (this.colLandNotified[c]) continue;
      const cx = L.gridX + c * L.cellW;
      const g = ctx.createLinearGradient(cx, L.gridY, cx, L.gridY + L.gridH);
      g.addColorStop(0, `rgba(255, 224, 108, ${0.42 * pulse})`);
      g.addColorStop(0.5, `rgba(255, 130, 32, ${0.18 * pulse})`);
      g.addColorStop(1, `rgba(255, 224, 108, ${0.42 * pulse})`);
      ctx.fillStyle = g;
      ctx.fillRect(cx, L.gridY, L.cellW, L.gridH);

      // Animated rising golden chevron energy bars along column sides
      ctx.save();
      ctx.beginPath();
      ctx.rect(cx, L.gridY, L.cellW, L.gridH);
      ctx.clip();
      ctx.strokeStyle = `rgba(255, 232, 140, ${0.65 * pulse})`;
      ctx.lineWidth = 2;
      for (let i = 0; i < 6; i++) {
        const yBar = L.gridY + L.gridH - (((this.time * 240 + i * 85) % (L.gridH + 80)) - 40);
        ctx.beginPath();
        ctx.moveTo(cx + 4, yBar + 10);
        ctx.lineTo(cx + 10, yBar);
        ctx.moveTo(cx + L.cellW - 4, yBar + 10);
        ctx.lineTo(cx + L.cellW - 10, yBar);
        ctx.stroke();
      }
      ctx.restore();

      ctx.strokeStyle = `rgba(255, 232, 128, ${0.95 * pulse})`;
      ctx.lineWidth = 3;
      ctx.shadowColor = '#ffb838';
      ctx.shadowBlur = 18;
      ctx.strokeRect(cx + 1.5, L.gridY + 1.5, L.cellW - 3, L.gridH - 3);
      ctx.shadowBlur = 0;
    }
  }

  private drawSparkleStar(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, alpha: number): void {
    if (alpha <= 0.04 || r <= 0.5) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const rad = i % 2 === 0 ? r : r * 0.24;
      if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawSymbols(ctx: CanvasRenderingContext2D, L: BoardLayout): void {
    if (!this.loaded) return;
    const drawSizeBase = Math.min(L.cellW, L.cellH) * 0.94;

    // 1. Subtle golden connecting energy arcs between winning cluster symbols!
    const winnersByCode = new Map<string, { x: number; y: number }[]>();
    for (let c = 0; c < COLS; c++) {
      for (let r = 0; r < ROWS; r++) {
        const ca = this.cells[c]?.[r];
        if (ca && ca.winning && !ca.shattering) {
          const code = cellCode(ca.cell);
          const list = winnersByCode.get(code) ?? [];
          list.push({
            x: L.gridX + c * L.cellW + L.cellW * 0.5,
            y: L.gridY + r * L.cellH + L.cellH * 0.5 + ca.yOffset * L.cellH,
          });
          winnersByCode.set(code, list);
        }
      }
    }
    if (winnersByCode.size > 0) {
      ctx.save();
      const pulse = 0.55 + 0.45 * Math.sin(this.time * 20);
      ctx.lineCap = 'round';
      for (const pts of winnersByCode.values()) {
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          ctx.strokeStyle = `rgba(255, 206, 84, ${0.30 * pulse})`;
          ctx.lineWidth = 4.5;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.quadraticCurveTo((a.x + b.x) * 0.5, (a.y + b.y) * 0.5 - 12 * Math.sin(this.time * 10 + i), b.x, b.y);
          ctx.stroke();
          ctx.strokeStyle = `rgba(255, 248, 200, ${0.65 * pulse})`;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Idle diagonal glimmer wave sweeping gracefully across board every ~4.2s
    const waveCycle = (this.time * 0.55) % 2.4; // 0..1.3 visible, rest pause

    for (let c = 0; c < COLS; c++) {
      for (let r = 0; r < ROWS; r++) {
        const ca = this.cells[c]?.[r];
        if (!ca || ca.alpha <= 0.01) continue;
        const code = cellCode(ca.cell);
        const sprite = this.sprites.get(code);
        if (!sprite || !sprite.complete || sprite.naturalWidth === 0) continue;

        const baseCenterX = L.gridX + c * L.cellW + L.cellW * 0.5;
        const baseCenterY = L.gridY + r * L.cellH + L.cellH * 0.5 + ca.yOffset * L.cellH;
        if (baseCenterY < L.gridY - L.cellH * 1.4 || baseCenterY > L.gridY + L.gridH + L.cellH) continue;

        // Kinetic vertical motion stretch while falling fast
        const fallStretch = !ca.landed && ca.vy > 6 ? Math.min(0.18, (ca.vy - 6) * 0.011) : 0;

        // Subtle continuous floating + breathing life per symbol tier
        let breathe = 1.0;
        let idleFloatY = 0;
        let idleRot = 0;
        const phase = c * 0.85 + r * 0.62;
        if (code === 'S') {
          breathe = 1.04 + Math.sin(this.time * 4.2 + phase) * 0.055 + ca.scatterPulse * 0.16;
          idleFloatY = Math.sin(this.time * 2.8 + phase) * 2.2;
        } else if (code === 'C') {
          breathe = 1.03 + Math.sin(this.time * 5.6 + c) * 0.045;
          idleFloatY = Math.cos(this.time * 3.4 + phase) * 2.0;
        } else if (code === 'M') {
          breathe = 1.04 + Math.sin(this.time * 4.8 + r) * 0.045 + ca.orbPulse * 0.2;
          idleFloatY = Math.sin(this.time * 3.0 + phase) * 1.8;
        } else if (code.startsWith('H')) {
          breathe = 1.01 + Math.sin(this.time * 2.6 + phase) * 0.018;
          if (code === 'H1') idleRot = Math.sin(this.time * 1.8 + phase) * 0.024;
        }
        if (ca.winning) {
          breathe = 1.12 + Math.sin(this.time * 18 + phase) * 0.065;
          idleRot = Math.sin(this.time * 14 + phase) * 0.045;
        }

        ctx.save();
        ctx.translate(baseCenterX, baseCenterY + (ca.landed ? idleFloatY : 0));
        ctx.scale(
          ca.scaleX * breathe * (1 - fallStretch * 0.45),
          ca.scaleY * breathe * (1 + fallStretch),
        );
        if (ca.rot || idleRot) ctx.rotate(ca.rot + idleRot);
        ctx.globalAlpha = ca.dim ? ca.alpha * 0.30 : ca.alpha;

        // Motion-blur ghost tail on fast-dropping symbols
        if (fallStretch > 0.03) {
          ctx.save();
          ctx.globalAlpha = 0.24;
          ctx.drawImage(sprite, -drawSizeBase * 0.5, -drawSizeBase * 0.72, drawSizeBase, drawSizeBase);
          ctx.restore();
        }

        // Winning rotating scalloped golden filigree wreath behind symbol
        if (ca.winning) {
          ctx.save();
          const wg = ctx.createRadialGradient(0, 0, drawSizeBase * 0.08, 0, 0, drawSizeBase * 0.62);
          wg.addColorStop(0, 'rgba(255, 240, 152, 0.80)');
          wg.addColorStop(0.55, 'rgba(245, 148, 36, 0.36)');
          wg.addColorStop(1, 'rgba(245, 148, 36, 0)');
          ctx.fillStyle = wg;
          ctx.beginPath();
          ctx.arc(0, 0, drawSizeBase * 0.62, 0, Math.PI * 2);
          ctx.fill();

          ctx.rotate(this.time * 2.8);
          ctx.strokeStyle = 'rgba(255, 236, 148, 0.95)';
          ctx.lineWidth = 2.4;
          ctx.setLineDash([drawSizeBase * 0.14, drawSizeBase * 0.09]);
          ctx.beginPath();
          ctx.arc(0, 0, drawSizeBase * 0.49, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }

        // ── Per-Symbol REAR Kinetic FX (halos, solar rays, rotating rings) ──
        if (!ca.dim) {
          if (code === 'S') {
            // Blazing rotating solar corona + multi-ring orrery orbit trails
            ctx.save();
            const sg = ctx.createRadialGradient(0, 0, drawSizeBase * 0.08, 0, 0, drawSizeBase * 0.62);
            sg.addColorStop(0, 'rgba(255, 240, 160, 0.72)');
            sg.addColorStop(0.55, 'rgba(255, 160, 32, 0.28)');
            sg.addColorStop(1, 'rgba(255, 120, 0, 0)');
            ctx.fillStyle = sg;
            ctx.beginPath();
            ctx.arc(0, 0, drawSizeBase * 0.62, 0, Math.PI * 2);
            ctx.fill();

            ctx.rotate(this.time * 0.9);
            for (let k = 0; k < 8; k++) {
              const a = (k * Math.PI) / 4;
              ctx.strokeStyle = 'rgba(255, 224, 112, 0.42)';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(Math.cos(a) * drawSizeBase * 0.34, Math.sin(a) * drawSizeBase * 0.34);
              ctx.lineTo(Math.cos(a) * drawSizeBase * 0.54, Math.sin(a) * drawSizeBase * 0.54);
              ctx.stroke();
            }
            ctx.restore();
          } else if (code === 'M' && isOrb(ca.cell)) {
            // Tier-escalating molten plasma aura around Chronos Orb
            const v = ca.cell.v;
            const haloCol = v >= 250 ? 'rgba(255,250,210,0.88)' : v >= 50 ? 'rgba(255,112,48,0.75)' : v >= 15 ? 'rgba(255,172,46,0.62)' : 'rgba(245,192,72,0.45)';
            const og = ctx.createRadialGradient(0, 0, drawSizeBase * 0.14, 0, 0, drawSizeBase * 0.58);
            og.addColorStop(0, haloCol);
            og.addColorStop(1, 'rgba(255,140,20,0)');
            ctx.fillStyle = og;
            ctx.beginPath();
            ctx.arc(0, 0, drawSizeBase * 0.58, 0, Math.PI * 2);
            ctx.fill();
            // Rotating notched plasma ring
            ctx.save();
            ctx.rotate(-this.time * (v >= 50 ? 2.6 : 1.4));
            ctx.strokeStyle = v >= 250 ? '#ffffff' : v >= 50 ? '#ffbc75' : '#ffcf66';
            ctx.lineWidth = v >= 50 ? 2.6 : 1.8;
            ctx.setLineDash([drawSizeBase * 0.18, drawSizeBase * 0.14]);
            ctx.beginPath();
            ctx.arc(0, 0, drawSizeBase * 0.48, 0, Math.PI * 2);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();
          } else if (code === 'C') {
            // Dual counter-rotating cyan Tesla containment rings
            ctx.save();
            ctx.rotate(this.time * 2.4);
            ctx.strokeStyle = `rgba(70, 255, 242, ${0.55 + 0.35 * Math.sin(this.time * 9)})`;
            ctx.lineWidth = 2.0;
            ctx.beginPath();
            ctx.arc(0, 0, drawSizeBase * 0.48, 0, Math.PI * 1.15);
            ctx.stroke();
            ctx.rotate(-this.time * 5.2);
            ctx.strokeStyle = 'rgba(200, 255, 252, 0.72)';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(0, 0, drawSizeBase * 0.43, Math.PI, Math.PI * 1.9);
            ctx.stroke();
            ctx.restore();
          } else if (code === 'H1') {
            // Royal sweeping aura behind Solar Crown
            const hg = ctx.createRadialGradient(0, 0, drawSizeBase * 0.1, 0, 0, drawSizeBase * 0.50);
            hg.addColorStop(0, `rgba(255, 198, 72, ${0.24 + 0.12 * Math.sin(this.time * 3.5 + phase)})`);
            hg.addColorStop(1, 'rgba(255, 180, 40, 0)');
            ctx.fillStyle = hg;
            ctx.beginPath();
            ctx.arc(0, 0, drawSizeBase * 0.50, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Draw crisp symbol sprite
        ctx.drawImage(sprite, -drawSizeBase * 0.5, -drawSizeBase * 0.5, drawSizeBase, drawSizeBase);

        // ── Per-Symbol FRONT Living Animations ─────────────────────────────
        if (!ca.dim && ca.landed) {
          // Subtle diagonal glimmer wave sweeping across the idle board
          const diag = (c + r) * 0.11;
          const dist = Math.abs(waveCycle - diag);
          if (dist < 0.12) {
            const gAlpha = (1 - dist / 0.12) * 0.34;
            ctx.save();
            ctx.beginPath();
            ctx.arc(0, 0, drawSizeBase * 0.42, 0, Math.PI * 2);
            ctx.clip();
            const sx = (waveCycle - diag) * drawSizeBase * 6.5;
            const sg = ctx.createLinearGradient(sx - 18, -drawSizeBase * 0.5, sx + 18, drawSizeBase * 0.5);
            sg.addColorStop(0, 'rgba(255,255,255,0)');
            sg.addColorStop(0.5, `rgba(255,248,215,${gAlpha})`);
            sg.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = sg;
            ctx.fillRect(-drawSizeBase * 0.5, -drawSizeBase * 0.5, drawSizeBase, drawSizeBase);
            ctx.restore();
          }

          if (code === 'H1') {
            // Ruby heart pulse & dancing crown tip sparkle
            const heart = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(this.time * 4.5 + phase), 3);
            this.drawSparkleStar(ctx, 0, drawSizeBase * 0.04, drawSizeBase * 0.12 * heart, '#ffd8d8', heart * 0.72);
            const tip = 0.5 + 0.5 * Math.sin(this.time * 6.2 + c);
            this.drawSparkleStar(ctx, drawSizeBase * 0.18, -drawSizeBase * 0.25, drawSizeBase * 0.09 * tip, '#fff6c4', tip * 0.85);
          } else if (code === 'H2') {
            // Animated cascading golden sand grains streaming through Hourglass neck!
            ctx.fillStyle = '#ffda66';
            for (let g = 0; g < 5; g++) {
              const frac = (this.time * 2.2 + g * 0.2 + phase) % 1;
              const sy = -drawSizeBase * 0.06 + frac * drawSizeBase * 0.31;
              const sx = Math.sin(frac * 14 + g) * 1.6;
              ctx.globalAlpha = (1 - frac * 0.5) * 0.9;
              ctx.beginPath();
              ctx.arc(sx, sy, Math.max(1.2, drawSizeBase * 0.022), 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.globalAlpha = 1;
          } else if (code === 'H3') {
            // Rotating golden gimbal tick ring & sapphire glint on Compass
            ctx.save();
            ctx.rotate(this.time * 0.55 + phase);
            ctx.strokeStyle = 'rgba(130, 198, 255, 0.55)';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(0, 0, drawSizeBase * 0.31, 0, Math.PI * 0.45);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(0, 0, drawSizeBase * 0.31, Math.PI, Math.PI * 1.45);
            ctx.stroke();
            ctx.restore();
            const sp = Math.pow(0.5 + 0.5 * Math.sin(this.time * 5.1 + phase), 4);
            this.drawSparkleStar(ctx, -drawSizeBase * 0.11, -drawSizeBase * 0.12, drawSizeBase * 0.10 * sp, '#d6edff', sp);
          } else if (code === 'H4') {
            // Counter-rotating Astrolabe emerald starlight arc
            ctx.save();
            ctx.rotate(-this.time * 0.65 + phase);
            ctx.strokeStyle = 'rgba(72, 255, 178, 0.55)';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(0, 0, drawSizeBase * 0.25, 0, Math.PI * 0.65);
            ctx.stroke();
            ctx.restore();
            const sp = Math.pow(0.5 + 0.5 * Math.sin(this.time * 4.4 + phase), 4);
            this.drawSparkleStar(ctx, 0, 0, drawSizeBase * 0.11 * sp, '#c8ffe6', sp * 0.85);
          } else if (code.startsWith('L')) {
            // Faceted crystal glint twinkle alternating by column/row
            const tw = Math.pow(Math.max(0, Math.sin(this.time * 2.8 + c * 2.1 + r * 3.3)), 10);
            if (tw > 0.08) {
              this.drawSparkleStar(ctx, -drawSizeBase * 0.12, -drawSizeBase * 0.12, drawSizeBase * 0.14 * tw, '#ffffff', tw);
            }
          } else if (code === 'S') {
            // Live orbiting planetary sparks around Astral Orrery!
            const pCols = ['#ff5566', '#46f5a6', '#5cb2ff'];
            for (let p = 0; p < 3; p++) {
              const a = this.time * (2.2 + p * 0.4) + (p * Math.PI * 2) / 3;
              const rx = Math.cos(a) * drawSizeBase * 0.42;
              const ry = Math.sin(a) * drawSizeBase * 0.24 * (p % 2 === 0 ? 1 : -1);
              ctx.fillStyle = pCols[p];
              ctx.shadowColor = pCols[p];
              ctx.shadowBlur = 8;
              ctx.beginPath();
              ctx.arc(rx, ry, Math.max(2.2, drawSizeBase * 0.042), 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.shadowBlur = 0;
            this.drawSparkleStar(ctx, 0, 0, drawSizeBase * (0.14 + 0.05 * Math.sin(this.time * 9)), '#fffce0', 0.85);
          } else if (code === 'C') {
            // Crackling live cyan Tesla lightning arcs around Catalyst diamond!
            ctx.save();
            ctx.strokeStyle = 'rgba(195, 255, 254, 0.92)';
            ctx.shadowColor = '#46fff2';
            ctx.shadowBlur = 10;
            ctx.lineWidth = 1.6;
            const jitter = Math.floor(this.time * 18);
            for (let arm = 0; arm < 2; arm++) {
              const a0 = ((jitter * 1.7 + arm * Math.PI) % (Math.PI * 2));
              const a1 = a0 + 0.9;
              const rad = drawSizeBase * 0.34;
              ctx.beginPath();
              ctx.moveTo(Math.cos(a0) * rad, Math.sin(a0) * rad);
              const mx = Math.cos((a0 + a1) * 0.5) * (rad + ((jitter + arm) % 2 === 0 ? 7 : -6));
              const my = Math.sin((a0 + a1) * 0.5) * (rad + ((jitter + arm) % 2 === 1 ? 7 : -6));
              ctx.lineTo(mx, my);
              ctx.lineTo(Math.cos(a1) * rad, Math.sin(a1) * rad);
              ctx.stroke();
            }
            ctx.restore();
          }
        }

        // Live numeric multiplier badge directly inside Chronos Orb (M)!
        if (isOrb(ca.cell)) {
          const v = ca.cell.v;
          if (!ca.dim && v >= 50) {
            // Orbiting diamond flare on high-value multiplier orbs
            const a = this.time * 4.5 + phase;
            this.drawSparkleStar(ctx, Math.cos(a) * drawSizeBase * 0.38, Math.sin(a) * drawSizeBase * 0.38, drawSizeBase * 0.11, '#fff6c8', 0.9);
          }
          const label = `${v}×`;
          const fs = Math.max(10, Math.floor(drawSizeBase * (v >= 100 ? 0.21 : 0.26)));
          ctx.font = `900 ${fs}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = Math.max(3, fs * 0.24);
          ctx.strokeStyle = v >= 100 ? '#2b1204' : '#3a1a05';
          ctx.strokeText(label, 0, 1);
          const col = v >= 250 ? '#ffffff' : v >= 50 ? '#fff0a6' : v >= 15 ? '#ffd06b' : '#ffe8b5';
          ctx.fillStyle = col;
          ctx.fillText(label, 0, 1);
        }

        // Tiny crisp label badge on Scatter (SCATTER) when non-compact
        if (code === 'S' && !L.compact) {
          const fs = Math.max(8, Math.floor(drawSizeBase * 0.13));
          ctx.font = `800 ${fs}px "Cinzel", serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.lineWidth = 3.2;
          ctx.strokeStyle = '#1f0e02';
          ctx.strokeText('SCATTER', 0, drawSizeBase * 0.47);
          ctx.fillStyle = '#ffeaa0';
          ctx.fillText('SCATTER', 0, drawSizeBase * 0.47);
        }

        ctx.restore();
      }
    }
  }

  private drawCrucible(ctx: CanvasRenderingContext2D, L: BoardLayout): void {
    if (this.bonusMode === 'base' && this.globalMult <= 0 && this.cruciblePulse <= 0.05) return;
    const x = L.crucibleX;
    const y = L.crucibleY;
    const r = (L.compact ? 14 : 26) * (1 + this.cruciblePulse * 0.25);

    ctx.save();
    ctx.translate(x, y);
    const active = this.globalMult > 0;
    if (active || this.cruciblePulse > 0) {
      ctx.shadowColor = this.bonusMode === 'solar' ? '#fff0a0' : '#ffaa36';
      ctx.shadowBlur = 16 + this.cruciblePulse * 22;
    }

    // Brass medallion housing
    const bg = ctx.createRadialGradient(0, -r * 0.25, 2, 0, 0, r * 1.15);
    bg.addColorStop(0, active ? '#4a2407' : '#26180f');
    bg.addColorStop(1, '#120904');
    ctx.fillStyle = bg;
    ctx.strokeStyle = active ? '#ffe07a' : '#a87d35';
    ctx.lineWidth = L.compact ? 2 : 3.5;
    ctx.beginPath();
    ctx.roundRect(-r * 1.45, -r * 0.72, r * 2.9, r * 1.44, r * 0.72);
    ctx.fill();
    ctx.stroke();

    ctx.shadowBlur = 0;
    const txt = active ? `${this.globalMult}×` : '1×';
    ctx.font = `900 ${L.compact ? 12 : 20}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = active ? '#fff4be' : '#b89f6e';
    ctx.fillText(txt, 0, 1);
    ctx.restore();
  }

  private drawShockwaves(ctx: CanvasRenderingContext2D): void {
    for (const s of this.shockwaves) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, s.alpha);
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawBeams(ctx: CanvasRenderingContext2D): void {
    for (const b of this.beams) {
      const t = Math.min(1, b.prog);
      const fade = b.prog > 1 ? Math.max(0, 1 - (b.prog - 1) / 0.35) : 1;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.strokeStyle = b.color;
      ctx.shadowColor = b.color;
      ctx.shadowBlur = 14;
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      const steps = 20;
      const limit = Math.max(1, Math.floor(steps * t));
      for (let i = 0; i <= limit; i++) {
        const u = i / steps;
        const iu = 1 - u;
        const px = iu * iu * b.sx + 2 * iu * u * b.cx + u * u * b.tx;
        const py = iu * iu * b.sy + 2 * iu * u * b.cy + u * u * b.ty;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();

      // Flying glowing orb head
      if (t < 1) {
        const iu = 1 - t;
        const hx = iu * iu * b.sx + 2 * iu * t * b.cx + t * t * b.tx;
        const hy = iu * iu * b.sy + 2 * iu * t * b.cy + t * t * b.ty;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(hx, hy, 8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      const a = Math.max(0, 1 - p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      if (p.kind === 'coin') {
        const squeeze = 0.4 + 0.6 * Math.abs(Math.cos(p.rot));
        ctx.scale(squeeze, 1);
        ctx.fillStyle = p.color;
        ctx.strokeStyle = '#78480a';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, p.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (p.kind === 'shard') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(0, -p.size);
        ctx.lineTo(p.size * 0.75, p.size * 0.65);
        ctx.lineTo(-p.size * 0.7, p.size * 0.45);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(0, 0, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawFloatingTexts(ctx: CanvasRenderingContext2D): void {
    for (const ft of this.floatingTexts) {
      const p = ft.life / ft.maxLife;
      const a = p < 0.7 ? 1 : Math.max(0, 1 - (p - 0.7) / 0.3);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(ft.x, ft.y);
      ctx.scale(ft.scale, ft.scale);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 ${this.layout.compact ? 14 : 22}px "JetBrains Mono", monospace`;
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(18, 8, 2, 0.92)';
      ctx.strokeText(ft.text, 0, 0);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, 0, 0);
      if (ft.sub) {
        ctx.font = `700 ${this.layout.compact ? 9 : 12}px "Cinzel", serif`;
        ctx.lineWidth = 3;
        ctx.strokeText(ft.sub, 0, this.layout.compact ? 13 : 19);
        ctx.fillStyle = '#fff5cf';
        ctx.fillText(ft.sub, 0, this.layout.compact ? 13 : 19);
      }
      ctx.restore();
    }
  }
}

import '@fontsource/cinzel/700.css';
import '@fontsource/cinzel/800.css';
import '@fontsource/cinzel/900.css';
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/700.css';
import '@fontsource/jetbrains-mono/800.css';
import './ui/styles.css';

import {
  AutoplayOptions,
  ModeName,
  MODES,
  ORB_VALUES,
  PAY_SYMBOLS,
  PAYTABLE,
  RoundRecord,
  SYMBOL_NAMES,
} from './types/game';
import { CURRENCIES, formatMicro, getStrings } from './i18n/strings';
import { readLaunchParams, RgsClient } from './rgs/client';
import { SoundEngine } from './audio/soundEngine';
import { FoundryRenderer } from './game/renderer';
import { ControllerSnapshot, GameController } from './game/controller';

async function bootstrap() {
  const root = document.getElementById('app')!;
  const params = readLaunchParams();
  const rgs = new RgsClient(params);
  const auth = await rgs.authenticate();

  // Stake Engine reviewer check: invalid rgs_url must display a clean connection error
  if (auth.error) {
    root.innerHTML = `
      <div class="conn-error">
        <div class="conn-card">
          <h2>Connection Error</h2>
          <p>${escapeHtml(auth.error)}</p>
          <p style="font-size:12px;color:#b8a381;">Please check your launch session and try again.</p>
        </div>
      </div>`;
    return;
  }

  const audio = new SoundEngine();
  let social = auth.config.jurisdiction?.socialCasino ?? params.social;
  let showcase: RoundRecord[] = [];
  let activeModal: 'none' | 'features' | 'confirmMode' | 'autoplay' | 'info' | 'settings' | 'replay' | 'bets' = 'none';
  let pendingConfirmMode: ModeName | null = null;
  let infoTab: 'paytable' | 'features' | 'ui' | 'disclaimer' = 'paytable';
  let autoRounds = 25;
  let autoStopFeature = true;
  let autoLossMult = 0;
  let autoWinMult = 0;

  // Build static app layout shell
  root.innerHTML = `
    <canvas class="game-canvas" id="foundry-canvas"></canvas>

    <header class="top-hud">
      <div class="brand-lockup">
        <div class="brand-crest">⚙</div>
        <div class="brand-text">
          <div class="brand-title">CHRONOS FOUNDRY</div>
          <div class="brand-sub">Clockwork Alchemy</div>
        </div>
      </div>
      <div class="hud-center">
        <div class="bonus-badge" id="bonus-badge">
          <span id="bonus-badge-title">EMBER SPINS</span>
          <span class="mono" id="bonus-badge-spins">10</span>
          <span class="mono" id="bonus-badge-mult">1×</span>
        </div>
        <div class="replay-bar" id="replay-bar">
          <span id="replay-label">REPLAY</span>
          <button id="replay-pause-btn">Pause</button>
          <button id="replay-exit-btn">Exit</button>
        </div>
      </div>
      <div class="hud-actions">
        <button class="icon-btn" id="btn-replay" title="Replay & History">↺</button>
        <button class="icon-btn" id="btn-info" title="Rules & Paytable">i</button>
        <button class="icon-btn" id="btn-sound" title="Toggle Sound">🔊</button>
        <button class="icon-btn" id="btn-settings" title="Settings">⚙</button>
      </div>
    </header>

    <aside class="side-rail">
      <button class="feature-trigger-btn" id="rail-features-btn">
        <span class="ft-icon">✹</span>
        <span class="ft-label" id="rail-features-lbl">FEATURES</span>
        <span class="ft-sub">50×–300×</span>
      </button>
      <button class="feature-trigger-btn" id="rail-ante-btn">
        <span class="ft-icon">✦</span>
        <span class="ft-label">OVERCLOCK</span>
        <span class="ft-sub" id="rail-ante-sub">OFF · 1.5×</span>
      </button>
    </aside>

    <div class="error-banner" id="error-banner">
      <span id="error-text"></span>
      <button id="error-close">OK</button>
    </div>

    <footer class="control-dock">
      <div class="dock-inner">
        <div class="dock-left">
          <div class="stat-box">
            <span class="stat-label" id="lbl-balance">Balance</span>
            <span class="stat-val" id="val-balance">0.00</span>
          </div>
          <div class="stat-box">
            <span class="stat-label" id="lbl-win">WIN</span>
            <span class="stat-val win-glow" id="val-win">0.00</span>
          </div>
        </div>

        <div class="dock-center">
          <button class="pill-ctrl mobile-feat-btn" id="mobile-feat-btn">✹</button>
          <div class="bet-stepper">
            <button class="step-btn" id="btn-bet-down" aria-label="Decrease">−</button>
            <div class="bet-readout" id="bet-readout" title="Select Size">
              <div class="stat-label" id="lbl-bet">BET</div>
              <div class="stat-val" id="val-bet">$1.00</div>
            </div>
            <button class="step-btn" id="btn-bet-up" aria-label="Increase">+</button>
          </div>
          <button class="spin-btn" id="btn-spin" aria-label="Spin">
            <span class="spin-icon">⟳</span>
            <span class="spin-txt" id="lbl-spin">SPIN</span>
          </button>
        </div>

        <div class="dock-right">
          <button class="pill-ctrl" id="btn-speed">1× NORM</button>
          <button class="pill-ctrl" id="btn-auto">AUTO</button>
        </div>
      </div>
    </footer>

    <!-- Full-screen Cinematic Transition / Win Celebration Overlay -->
    <div class="fx-overlay" id="fx-overlay"></div>

    <!-- Modal Backdrop -->
    <div class="modal-backdrop" id="modal-backdrop"></div>

    <!-- Cinematic Title Splash Screen -->
    <section class="splash-screen" id="splash-screen">
      <div class="splash-panel">
        <div class="splash-kicker">Clockwork Alchemy · 6×5 Scatter Cascade</div>
        <h1 class="splash-title">CHRONOS<span>FOUNDRY</span></h1>
        <div class="splash-symbols">
          <img src="./assets/H1.png" alt="Solar Crown" />
          <img src="./assets/S.png" alt="Astral Orrery" />
          <img src="./assets/C.png" alt="Aether Catalyst" />
          <img src="./assets/H2.png" alt="Phoenix Hourglass" />
        </div>
        <div class="splash-highlights">
          <div class="splash-chip">Up to <strong>128×</strong> Forged Cell Heat</div>
          <div class="splash-chip"><strong>500×</strong> Chronos Orbs</div>
          <div class="splash-chip"><strong>15,000×</strong> Max Win</div>
          <div class="splash-chip">RTP <strong>96.30%–96.50%</strong></div>
        </div>
        <div class="splash-loader" id="splash-loader"><div class="splash-loader-bar" id="splash-loader-bar"></div></div>
        <button class="cta-btn" id="btn-enter" disabled>Loading Forge…</button>
      </div>
    </section>
  `;

  const canvas = document.getElementById('foundry-canvas') as HTMLCanvasElement;
  const renderer = new FoundryRenderer(canvas);
  renderer.start();

  // Pick initial bet level matching RGS config.defaultBetLevel (fallback safely)
  const betLevels = auth.config.betLevels?.length ? auth.config.betLevels : [10_000, 1_000_000];
  let defaultIdx = betLevels.findIndex((b) => b === auth.config.defaultBetLevel);
  if (defaultIdx < 0) defaultIdx = Math.min(betLevels.length - 1, Math.max(0, Math.floor(betLevels.length / 2)));

  const ctrl = new GameController(renderer, audio, rgs, {
    balance: auth.balance,
    currency: auth.currency,
    social,
    betLevels,
    betIndex: defaultIdx,
  });

  // Load showcase real-math replays exported by math/build_math.py
  fetch('./demo_showcase.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (d?.showcase) {
        showcase = d.showcase.map((s: Record<string, unknown>, idx: number) => ({
          id: `SC-${idx + 1}`,
          timestamp: Date.now(),
          mode: s.mode as ModeName,
          cost: s.cost as number,
          baseAmount: ctrl.currentBet(),
          payoutMultiplier: s.payoutMultiplier as number,
          events: s.events,
          currency: ctrl.state.currency,
          title: s.title as string,
          subtitle: s.subtitle as string,
        }));
      }
    })
    .catch(() => {});

  // Preload all sprites & backgrounds
  const bar = document.getElementById('splash-loader-bar')!;
  const enterBtn = document.getElementById('btn-enter') as HTMLButtonElement;
  await renderer.loadAssets((pct) => {
    bar.style.width = `${pct}%`;
  });
  document.getElementById('splash-loader')!.style.display = 'none';
  enterBtn.disabled = false;
  enterBtn.textContent = 'Enter Foundry';

  enterBtn.addEventListener('click', () => {
    audio.unlock();
    audio.bonusCurtain();
    audio.setMood('base');
    document.getElementById('splash-screen')!.classList.add('hidden');
    if (auth.round) {
      ctrl.resumeActiveRound(auth.round);
    }
  });

  // ── UI Binding & Render Sync ───────────────────────────────────────────────
  const fxOverlay = document.getElementById('fx-overlay')!;
  const modalBackdrop = document.getElementById('modal-backdrop')!;

  function renderUI(s: ControllerSnapshot) {
    const t = getStrings(s.social);
    document.getElementById('lbl-balance')!.textContent = t.balance;
    document.getElementById('val-balance')!.textContent = formatMicro(s.balance, s.currency);
    document.getElementById('lbl-win')!.textContent = t.win;
    document.getElementById('val-win')!.textContent = formatMicro(s.winDisplay, s.currency);
    document.getElementById('lbl-bet')!.textContent = s.mode === 'ante_forge' ? `${t.bet} (1.5×)` : t.bet;
    const activeCost = (MODES.find((m) => m.name === s.mode)?.cost ?? 1) * ctrl.currentBet();
    document.getElementById('val-bet')!.textContent = formatMicro(s.mode === 'ante_forge' ? activeCost : ctrl.currentBet(), s.currency);
    document.getElementById('lbl-spin')!.textContent = s.autoplayRemaining !== null ? 'STOP' : t.spin;
    document.getElementById('rail-features-lbl')!.textContent = t.bonusBuyBtn;

    const anteBtn = document.getElementById('rail-ante-btn')!;
    anteBtn.classList.toggle('ante-active', s.mode === 'ante_forge');
    document.getElementById('rail-ante-sub')!.textContent = s.mode === 'ante_forge' ? 'ON · 1.5×' : 'OFF · 1.5×';
    (anteBtn as HTMLButtonElement).disabled = s.busy || s.replaying;
    (document.getElementById('rail-features-btn') as HTMLButtonElement).disabled = s.busy || s.replaying;
    (document.getElementById('mobile-feat-btn') as HTMLButtonElement).disabled = s.busy || s.replaying;

    (document.getElementById('btn-bet-down') as HTMLButtonElement).disabled = s.busy || s.replaying || s.betIndex <= 0;
    (document.getElementById('btn-bet-up') as HTMLButtonElement).disabled = s.busy || s.replaying || s.betIndex >= s.betLevels.length - 1;

    const spinBtn = document.getElementById('btn-spin') as HTMLButtonElement;
    spinBtn.classList.toggle('spinning', s.busy && s.autoplayRemaining === null);
    spinBtn.classList.toggle('auto-stop', s.autoplayRemaining !== null);
    spinBtn.disabled = s.replaying;

    const spBtn = document.getElementById('btn-speed')!;
    spBtn.textContent = s.speed === 'super' ? '3× TURBO' : s.speed === 'turbo' ? '2× FAST' : '1× NORM';
    spBtn.classList.toggle('active', s.speed !== 'normal');

    const autoBtn = document.getElementById('btn-auto')!;
    autoBtn.textContent = s.autoplayRemaining === null ? 'AUTO' : s.autoplayRemaining === 0 ? '∞' : `${s.autoplayRemaining}`;
    autoBtn.classList.toggle('active', s.autoplayRemaining !== null);

    // Bonus HUD Badge
    const bBadge = document.getElementById('bonus-badge')!;
    bBadge.classList.toggle('active', s.inBonus);
    bBadge.classList.toggle('solar', s.bonusTier === 'solar');
    if (s.inBonus) {
      document.getElementById('bonus-badge-title')!.textContent = s.bonusTier === 'solar' ? 'SOLAR SPINS' : 'EMBER SPINS';
      document.getElementById('bonus-badge-spins')!.textContent = `LEFT: ${s.bonusSpinsLeft}`;
      document.getElementById('bonus-badge-mult')!.textContent = `${Math.max(1, s.globalMult)}×`;
    }

    // Replay bar
    const rBar = document.getElementById('replay-bar')!;
    rBar.classList.toggle('active', s.replaying);
    if (s.replaying) {
      document.getElementById('replay-label')!.textContent = s.statusText || 'REPLAY';
    }

    // Error banner
    const eb = document.getElementById('error-banner')!;
    eb.classList.toggle('show', Boolean(s.errorBanner));
    if (s.errorBanner) document.getElementById('error-text')!.textContent = s.errorBanner;

    // Sound mute indicator
    const snd = document.getElementById('btn-sound')!;
    snd.textContent = audio.muted ? '🔇' : '🔊';
    snd.classList.toggle('muted', audio.muted);

    // Render cinematic transition / celebration overlay
    renderOverlay(s);
  }

  let lastOverlayKey = '';
  function renderOverlay(s: ControllerSnapshot) {
    const ov = s.overlay;
    if (ov.kind === 'none') {
      fxOverlay.classList.remove('active', 'bigwin-bg');
      fxOverlay.innerHTML = '';
      lastOverlayKey = 'none';
      return;
    }
    if (ov.kind === 'bigWin') {
      fxOverlay.classList.add('active', 'bigwin-bg');
      // Avoid recreating DOM each RAF frame — update text cleanly
      const key = `bigwin-${ov.tier}`;
      if (lastOverlayKey !== key) {
        lastOverlayKey = key;
        fxOverlay.innerHTML = `
          <div class="curtain-content ${ov.tier === 'GRAND OVERLOAD' ? 'solar' : ''}">
            <div class="fx-kicker">Chronos Foundry</div>
            <div class="fx-title" id="bw-tier">${ov.tier}</div>
            <div class="fx-num" id="bw-amt">${formatMicro(ov.currentAmount, s.currency)}</div>
            <div class="fx-sub" id="bw-mult">${ov.multX.toFixed(2)}×</div>
            <div class="fx-skip">Click or press Space to skip</div>
          </div>`;
      } else {
        const amtEl = document.getElementById('bw-amt');
        if (amtEl) amtEl.textContent = formatMicro(ov.currentAmount, s.currency);
      }
      return;
    }

    const key = JSON.stringify(ov);
    if (lastOverlayKey === key) return;
    lastOverlayKey = key;
    fxOverlay.classList.add('active');
    fxOverlay.classList.remove('bigwin-bg');

    if (ov.kind === 'curtain') {
      fxOverlay.innerHTML = `
        <div class="curtain-door left"></div>
        <div class="curtain-door right"></div>
        <div class="curtain-content ${ov.tier === 'solar' ? 'solar' : ''}">
          <div class="fx-kicker">${ov.tier === 'solar' ? '6+ Astral Orreries' : 'Bonus Unlocked'}</div>
          <div class="fx-title">${ov.tier === 'solar' ? 'SOLAR SPINS' : 'EMBER SPINS'}</div>
          <div class="fx-num">${ov.spins} FREE SPINS</div>
          <div class="fx-sub">${ov.preMarked ? 'All 30 Forge Cells Pre-Marked · Enhanced Chronos Orbs' : 'Persistent Forge Cell Heat · Global Bonus Multiplier'}</div>
          <div class="fx-skip">Click or Space to continue</div>
        </div>`;
    } else if (ov.kind === 'retrigger') {
      fxOverlay.innerHTML = `
        <div class="curtain-content solar">
          <div class="fx-kicker">Orrery Alignment</div>
          <div class="fx-title">+${ov.extra} EXTRA SPINS</div>
          <div class="fx-sub">${ov.totalRemaining} Free Spins Remaining${ov.boostHeat ? ' · Double Heat Upgrade Active!' : ''}</div>
        </div>`;
    } else if (ov.kind === 'bonusSummary') {
      fxOverlay.innerHTML = `
        <div class="curtain-door left"></div>
        <div class="curtain-door right"></div>
        <div class="curtain-content ${ov.tier === 'solar' ? 'solar' : ''}">
          <div class="fx-kicker">${ov.tier === 'solar' ? 'Solar Spins Complete' : 'Ember Spins Complete'}</div>
          <div class="fx-title">TOTAL WIN</div>
          <div class="fx-num">${formatMicro(ov.totalWin, s.currency)}</div>
          <div class="summary-grid">
            <div class="summary-cell"><div class="sc-lbl">Spins Played</div><div class="sc-val">${ov.spinsPlayed}</div></div>
            <div class="summary-cell"><div class="sc-lbl">Global Mult</div><div class="sc-val">${Math.max(1, ov.globalMult)}×</div></div>
            <div class="summary-cell"><div class="sc-lbl">Peak Cell Heat</div><div class="sc-val">${ov.peakHeat >= 2 ? `${ov.peakHeat}×` : 'Marked'}</div></div>
            <div class="summary-cell"><div class="sc-lbl">Best Spin</div><div class="sc-val">${formatMicro(ov.bestSingleSpin, s.currency)}</div></div>
          </div>
          <div class="fx-skip">Click or Space to return</div>
        </div>`;
    }
  }

  ctrl.subscribe(renderUI);

  // ── Modal Renderer ─────────────────────────────────────────────────────────
  function closeModal() {
    activeModal = 'none';
    pendingConfirmMode = null;
    modalBackdrop.classList.remove('open');
    modalBackdrop.innerHTML = '';
  }

  function openModal(kind: typeof activeModal) {
    activeModal = kind;
    audio.uiClick();
    renderModal();
    modalBackdrop.classList.add('open');
  }

  function renderModal() {
    const s = ctrl.state;
    const t = getStrings(s.social);
    const baseAmt = ctrl.currentBet();

    const cardImg: Record<ModeName, string> = {
      base: './assets/card_base.jpg',
      ante_forge: './assets/card_ante.jpg',
      furnace_drop: './assets/card_forged.jpg',
      ember_spins: './assets/card_ember.jpg',
      solar_spins: './assets/card_solar.jpg',
    };
    const volPips = (v: string) => {
      const lit = v === 'Extreme' ? 5 : v === 'Very High' ? 4 : 3;
      return Array.from({ length: 5 }, (_, i) => `<span class="vol-pip ${i < lit ? 'lit' : ''}"></span>`).join('');
    };
    const renderModeCard = (m: typeof MODES[number], featured: boolean) => {
      const ml = t.modeLabels[m.name];
      const costStr = formatMicro(Math.round(baseAmt * m.cost), s.currency);
      const selected = s.mode === m.name;
      return `
        <div class="mode-tile ${featured ? 'featured' : 'compact-mode'} ${selected ? 'selected' : ''}" style="--card-accent:${m.accent};">
          <div class="mode-art">
            <img src="${cardImg[m.name]}" alt="${ml.title}" />
            <span class="mode-cost-pill">${m.cost}×</span>
            <span class="mode-rtp-pill">RTP ${m.rtp.toFixed(2)}%</span>
          </div>
          <div class="mode-body">
            <h3>${m.icon} ${ml.title}</h3>
            <div class="mode-meta">
              <span class="vol-meter" title="${m.volatility} Volatility">${volPips(m.volatility)} <em>${m.volatility}</em></span>
              <span class="max-pill">MAX ${m.maxWinX.toLocaleString()}×</span>
            </div>
            <p>${ml.desc}</p>
            <button class="mode-action-btn ${m.cost <= 2 ? 'secondary' : ''}" data-pick-mode="${m.name}">
              ${m.cost <= 2 ? (selected ? '✓ ACTIVE' : `SELECT · ${m.cost}×`) : `${t.buyAction} · ${costStr}`}
            </button>
          </div>
        </div>`;
    };

    if (activeModal === 'features') {
      const playModes = MODES.filter((m) => m.cost <= 2);
      const buyModes = MODES.filter((m) => m.cost > 2);
      modalBackdrop.innerHTML = `
        <div class="modal-card features-modal">
          <div class="modal-header">
            <div>
              <h2>${t.bonusBuyTitle}</h2>
              <div class="modal-sub">Select a base mode or launch an instant feature round · Max Win 15,000×</div>
            </div>
            <button class="modal-close" data-close="1">×</button>
          </div>
          <div class="modal-body">
            <div class="mode-section-label">Instant Feature Rounds</div>
            <div class="mode-grid three-col">
              ${buyModes.map((m) => renderModeCard(m, true)).join('')}
            </div>
            <div class="mode-section-label">Standard Modes</div>
            <div class="mode-grid two-col">
              ${playModes.map((m) => renderModeCard(m, false)).join('')}
            </div>
          </div>
        </div>`;
    } else if (activeModal === 'confirmMode' && pendingConfirmMode) {
      const m = MODES.find((x) => x.name === pendingConfirmMode)!;
      const ml = t.modeLabels[m.name];
      const costMicro = Math.round(baseAmt * m.cost);
      modalBackdrop.innerHTML = `
        <div class="modal-card narrow" style="--card-accent:${m.accent};">
          <div class="confirm-hero">
            <img src="${cardImg[m.name]}" alt="${ml.title}" />
            <span class="mode-cost-pill">${m.cost}×</span>
            <button class="modal-close confirm-close" data-close="1">×</button>
          </div>
          <div class="modal-body">
            <h3 style="font-family:var(--font-display);font-size:20px;color:var(--brass-bright);">${m.icon} ${ml.title}</h3>
            <p>${ml.desc}</p>
            <div class="summary-grid">
              <div class="summary-cell"><div class="sc-lbl">${t.costLabel}</div><div class="sc-val">${formatMicro(costMicro, s.currency)}</div></div>
              <div class="summary-cell"><div class="sc-lbl">Mode RTP</div><div class="sc-val">${m.rtp.toFixed(2)}%</div></div>
              <div class="summary-cell"><div class="sc-lbl">Max Win</div><div class="sc-val">${m.maxWinX.toLocaleString()}×</div></div>
              <div class="summary-cell"><div class="sc-lbl">Volatility</div><div class="sc-val">${m.volatility}</div></div>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn-ghost" data-close="1">Cancel</button>
            <button class="btn-primary" id="btn-confirm-mode">${t.confirmModeAction}</button>
          </div>
        </div>`;
    } else if (activeModal === 'autoplay') {
      modalBackdrop.innerHTML = `
        <div class="modal-card narrow">
          <div class="modal-header">
            <h2>${t.confirmAutoplay}</h2>
            <button class="modal-close" data-close="1">×</button>
          </div>
          <div class="modal-body">
            <p style="font-size:12px;color:var(--muted);">${t.autoplayNote}</p>
            <div>
              <div class="stat-label" style="margin-bottom:6px;">Rounds</div>
              <div class="chip-row">
                ${[10, 25, 50, 100, 0].map((n) => `<button class="chip-opt ${autoRounds === n ? 'active' : ''}" data-auto-n="${n}">${n === 0 ? '∞' : n}</button>`).join('')}
              </div>
            </div>
            <label class="form-row" style="cursor:pointer;">
              <span>Stop when bonus feature triggers</span>
              <input type="checkbox" id="chk-stop-feat" ${autoStopFeature ? 'checked' : ''} />
            </label>
            <div class="form-row">
              <span>Loss limit (× base)</span>
              <select class="foundry-select" id="sel-loss">
                <option value="0" ${autoLossMult === 0 ? 'selected' : ''}>Disabled</option>
                <option value="50" ${autoLossMult === 50 ? 'selected' : ''}>50×</option>
                <option value="100" ${autoLossMult === 100 ? 'selected' : ''}>100×</option>
                <option value="250" ${autoLossMult === 250 ? 'selected' : ''}>250×</option>
              </select>
            </div>
            <div class="form-row">
              <span>Single win limit (× base)</span>
              <select class="foundry-select" id="sel-win">
                <option value="0" ${autoWinMult === 0 ? 'selected' : ''}>Disabled</option>
                <option value="50" ${autoWinMult === 50 ? 'selected' : ''}>50×</option>
                <option value="150" ${autoWinMult === 150 ? 'selected' : ''}>150×</option>
                <option value="500" ${autoWinMult === 500 ? 'selected' : ''}>500×</option>
              </select>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn-ghost" data-close="1">Cancel</button>
            <button class="btn-primary" id="btn-start-auto">${t.startAutoplay}</button>
          </div>
        </div>`;
    } else if (activeModal === 'bets') {
      modalBackdrop.innerHTML = `
        <div class="modal-card narrow">
          <div class="modal-header">
            <h2>${t.betLevel}</h2>
            <button class="modal-close" data-close="1">×</button>
          </div>
          <div class="modal-body">
            <div class="chip-row">
              ${s.betLevels.map((lvl, i) => `<button class="chip-opt ${i === s.betIndex ? 'active' : ''}" data-bet-idx="${i}">${formatMicro(lvl, s.currency)}</button>`).join('')}
            </div>
          </div>
        </div>`;
    } else if (activeModal === 'info') {
      modalBackdrop.innerHTML = `
        <div class="modal-card">
          <div class="modal-header">
            <h2>Chronos Foundry — Rules & ${t.paytableTab}</h2>
            <button class="modal-close" data-close="1">×</button>
          </div>
          <div class="modal-tabs">
            <button class="tab-btn ${infoTab === 'paytable' ? 'active' : ''}" data-tab="paytable">${t.paytableTab}</button>
            <button class="tab-btn ${infoTab === 'features' ? 'active' : ''}" data-tab="features">Features & Modes</button>
            <button class="tab-btn ${infoTab === 'ui' ? 'active' : ''}" data-tab="ui">UI Guide</button>
            <button class="tab-btn ${infoTab === 'disclaimer' ? 'active' : ''}" data-tab="disclaimer">Disclaimer</button>
          </div>
          <div class="modal-body">
            ${infoTab === 'paytable' ? `
              <p>${t.paysDesc}</p>
              <div class="paytable-grid">
                ${PAY_SYMBOLS.map((sym) => {
                  const [p8, p10, p12] = PAYTABLE[sym];
                  return `
                    <div class="pay-card">
                      <img src="./assets/${sym}.png" alt="${SYMBOL_NAMES[sym]}" />
                      <div class="p-name">${SYMBOL_NAMES[sym]}</div>
                      <div class="pay-rows">
                        <div><span>8–9</span><span>${(p8 / 100).toFixed(2)}×</span></div>
                        <div><span>10–11</span><span>${(p10 / 100).toFixed(2)}×</span></div>
                        <div><span>12+</span><span>${(p12 / 100).toFixed(2)}×</span></div>
                      </div>
                    </div>`;
                }).join('')}
              </div>
              <div class="rules-box">
                <h4>Special Symbols</h4>
                <div class="paytable-grid" style="grid-template-columns:repeat(auto-fit,minmax(175px,1fr));">
                  <div class="pay-card"><img src="./assets/S.png" alt="Scatter" /><div class="p-name">Astral Orrery (Scatter)</div><p style="font-size:11px;text-align:center;">4 → 10 Ember Spins<br/>5 → 12 Ember Spins<br/>6+ → 15 Solar Spins<br/>Retrigger: 3→+5 · 4+→+10</p></div>
                  <div class="pay-card"><img src="./assets/M.png" alt="Orb" /><div class="p-name">Chronos Orb</div><p style="font-size:11px;text-align:center;">Values: ${ORB_VALUES.join('×, ')}×</p></div>
                  <div class="pay-card"><img src="./assets/C.png" alt="Catalyst" /><div class="p-name">Aether Catalyst</div><p style="font-size:11px;text-align:center;">Upgrades ALL marked cells by +1 heat tier (up to 128×) and triggers a refill cascade.</p></div>
                </div>
              </div>
            ` : infoTab === 'features' ? `
              <div class="rules-box">
                <h4>Tempered Cell Heat Multipliers</h4>
                <p>When a winning cluster shatters, each cell underneath steps up through heat tiers: <strong>Marked → 2× → 4× → 8× → 16× → 32× → 64× → 128×</strong>. When a winning cluster hits heated cells, their active multipliers are <strong>added together</strong> to multiply that cluster's reward. Heat resets each round in base play, <strong>persists across all Free Spins</strong>, and starts <strong>all 30 cells pre-marked</strong> in Solar Spins.</p>
              </div>
              <div class="rules-box">
                <h4>Chronos Orbs & Global Multiplier</h4>
                <p>At the end of a winning cascade sequence, all Chronos Orbs on the grid fire into the Multiplier Crucible and sum together to multiply the spin total. In Free Spins, orbs on winning spins also add permanently to the <strong>Global Bonus Multiplier</strong> for all remaining spins.</p>
              </div>
              <div class="rules-box">
                <h4>Playable Modes, RTP & Max Win</h4>
                <table class="rules-table">
                  <thead><tr><th>Mode</th><th>ID</th><th>${t.costLabel}</th><th>RTP</th><th>Max Win</th></tr></thead>
                  <tbody>
                    ${MODES.map((m) => `<tr><td>${t.modeLabels[m.name].title}</td><td class="mono">${m.name}</td><td class="mono">${m.cost}×</td><td class="mono">${m.rtp.toFixed(2)}%</td><td class="mono">${m.maxWinX.toLocaleString()}×</td></tr>`).join('')}
                  </tbody>
                </table>
              </div>
            ` : infoTab === 'ui' ? `
              <div class="rules-box">
                <h4>Controls & UI Guide</h4>
                <table class="rules-table">
                  <tbody>
                    <tr><td><strong>${t.spin} / Spacebar</strong></td><td>Starts a round or skips count-up / win animations.</td></tr>
                    <tr><td><strong>− / + / ${t.betLevel}</strong></td><td>Selects any supported base ${s.social ? 'play' : 'bet'} size (including small denominations).</td></tr>
                    <tr><td><strong>${t.bonusBuyBtn}</strong></td><td>Opens all 5 stateless modes with exact ${t.costLabel.toLowerCase()}, RTP, and confirmation prompt above 2×.</td></tr>
                    <tr><td><strong>AUTO</strong></td><td>Opens confirmed ${t.autoplay.toLowerCase()} with round count, feature stop, loss & win limits.</td></tr>
                    <tr><td><strong>1× / 2× / 3×</strong></td><td>Cycles animation speed while keeping all win values legible.</td></tr>
                    <tr><td><strong>↺ Replay</strong></td><td>View recent rounds and featured simulated rounds step-by-step.</td></tr>
                    <tr><td><strong>🔊 / ⚙</strong></td><td>Mute audio or adjust music/SFX volume${rgs.isRemote ? '' : ', switch demo token/currency, or toggle Social Mode preview'}.</td></tr>
                  </tbody>
                </table>
              </div>
            ` : `
              <div class="rules-box">
                <h4>Stateless Fairness & Integrity</h4>
                <p>${t.rulesBetClause}</p>
              </div>
              <div class="rules-box">
                <h4>General Disclaimer</h4>
                <p>${t.disclaimer}</p>
              </div>
              <div class="rules-box">
                <h4>Audio & Music Credits</h4>
                <p style="font-size:12px;color:#dfd1b8;">
                  "Crusade", "Volatile Reaction", "Black Vortex" — Kevin MacLeod (incompetech.com). Licensed under Creative Commons: By Attribution 4.0 License.<br/>
                  Sound Effects — Recorded foley & chimes from Kenney.nl (Impact, RPG, Casino, Interface, Digital, Music Jingles) &amp; OpenGameArt (bart), CC0 1.0 Public Domain.
                </p>
              </div>
              <div class="rules-box">
                <h4>Environment</h4>
                <p class="mono" style="font-size:12px;">Mode: ${rgs.isRemote ? 'Remote Gaming Server (Live)' : 'Standalone Local Studio Preview'} · Jurisdiction: ${s.social ? 'Social (SC/GC)' : 'Standard'}</p>
              </div>
            `}
          </div>
        </div>`;
    } else if (activeModal === 'settings') {
      modalBackdrop.innerHTML = `
        <div class="modal-card narrow">
          <div class="modal-header">
            <h2>Settings</h2>
            <button class="modal-close" data-close="1">×</button>
          </div>
          <div class="modal-body">
            <label class="form-row"><span>Mute All Audio</span><input type="checkbox" id="set-mute" ${audio.muted ? 'checked' : ''} /></label>
            <div class="form-row"><span>Music Volume</span><input type="range" id="set-music" min="0" max="100" value="${Math.round(audio.musicVol * 100)}" /></div>
            <div class="form-row"><span>SFX Volume</span><input type="range" id="set-sfx" min="0" max="100" value="${Math.round(audio.sfxVol * 100)}" /></div>
            ${!rgs.isRemote ? `
              <label class="form-row"><span>Social Mode Preview (Stake.us)</span><input type="checkbox" id="set-social" ${s.social ? 'checked' : ''} /></label>
              <div class="form-row">
                <span>${t.currencyLabel}</span>
                <select class="foundry-select" id="set-curr">
                  ${Object.keys(CURRENCIES).map((code) => `<option value="${code}" ${s.currency === code ? 'selected' : ''}>${code}</option>`).join('')}
                </select>
              </div>
              <div class="form-row">
                <span>Demo ${t.balance}</span>
                <button class="btn-ghost" id="btn-topup">Refill to 10,000</button>
              </div>
            ` : ''}
          </div>
        </div>`;
    } else if (activeModal === 'replay') {
      modalBackdrop.innerHTML = `
        <div class="modal-card">
          <div class="modal-header">
            <h2>Round Replay & History</h2>
            <button class="modal-close" data-close="1">×</button>
          </div>
          <div class="modal-body">
            ${showcase.length ? `
              <h4 style="font-family:var(--font-display);color:var(--brass-bright);font-size:13px;">Featured Math Book Showcases (Python Verified)</h4>
              <div class="replay-list">
                ${showcase.map((sc, i) => `
                  <div class="replay-item">
                    <div>
                      <div class="ri-title">${escapeHtml(sc.title || sc.mode)}</div>
                      <div class="ri-sub">mode: ${sc.mode} · ${(sc.payoutMultiplier / 100).toFixed(2)}×</div>
                    </div>
                    <button class="mode-action-btn" style="width:auto;padding:6px 14px;" data-play-showcase="${i}">Watch</button>
                  </div>`).join('')}
              </div>
            ` : ''}
            <h4 style="font-family:var(--font-display);color:var(--brass-bright);font-size:13px;margin-top:6px;">Recent Session Rounds</h4>
            <div class="replay-list">
              ${s.history.length === 0 ? `<p style="font-size:12px;color:var(--muted);">No rounds played yet in this session.</p>` :
                s.history.map((h, i) => `
                  <div class="replay-item">
                    <div>
                      <div class="ri-title">${h.id} · mode: ${h.mode}</div>
                      <div class="ri-sub">${formatMicro(Math.round(h.baseAmount * h.payoutMultiplier / 100), h.currency)} (${(h.payoutMultiplier / 100).toFixed(2)}×)</div>
                    </div>
                    <button class="mode-action-btn secondary" style="width:auto;padding:6px 14px;" data-play-history="${i}">Replay</button>
                  </div>`).join('')}
            </div>
          </div>
        </div>`;
    }
  }

  // Event delegation inside modal
  modalBackdrop.addEventListener('click', (e) => {
    const el = e.target as HTMLElement;
    if (el === modalBackdrop || el.dataset.close) { closeModal(); return; }
    if (el.dataset.tab) {
      infoTab = el.dataset.tab as typeof infoTab;
      audio.uiClick();
      renderModal();
      return;
    }
    if (el.dataset.pickMode) {
      const mName = el.dataset.pickMode as ModeName;
      const meta = MODES.find((m) => m.name === mName)!;
      if (meta.requiresConfirm) {
        pendingConfirmMode = mName;
        openModal('confirmMode');
      } else {
        ctrl.setMode(mName);
        closeModal();
      }
      return;
    }
    if (el.id === 'btn-confirm-mode' && pendingConfirmMode) {
      const m = pendingConfirmMode;
      closeModal();
      ctrl.spin(m);
      return;
    }
    if (el.dataset.autoN !== undefined) {
      autoRounds = Number(el.dataset.autoN);
      renderModal();
      return;
    }
    if (el.id === 'btn-start-auto') {
      const opts: AutoplayOptions = {
        rounds: autoRounds,
        stopOnFeature: autoStopFeature,
        lossLimitMultiplier: autoLossMult,
        singleWinMultiplier: autoWinMult,
      };
      closeModal();
      ctrl.startAutoplay(opts);
      return;
    }
    if (el.dataset.betIdx !== undefined) {
      ctrl.setBetIndex(Number(el.dataset.betIdx));
      closeModal();
      return;
    }
    if (el.id === 'btn-topup') {
      ctrl.topUpDemo();
      renderModal();
      return;
    }
    if (el.dataset.playShowcase !== undefined) {
      const sc = showcase[Number(el.dataset.playShowcase)];
      closeModal();
      if (sc) ctrl.playReplay({ ...sc, baseAmount: ctrl.currentBet(), currency: ctrl.state.currency });
      return;
    }
    if (el.dataset.playHistory !== undefined) {
      const hr = ctrl.state.history[Number(el.dataset.playHistory)];
      closeModal();
      if (hr) ctrl.playReplay(hr);
      return;
    }
  });

  modalBackdrop.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    if (el.id === 'chk-stop-feat') autoStopFeature = (el as HTMLInputElement).checked;
    else if (el.id === 'sel-loss') autoLossMult = Number(el.value);
    else if (el.id === 'sel-win') autoWinMult = Number(el.value);
    else if (el.id === 'set-mute') { audio.setMuted((el as HTMLInputElement).checked); renderUI(ctrl.state); }
    else if (el.id === 'set-social') { ctrl.setSocial((el as HTMLInputElement).checked); renderModal(); }
    else if (el.id === 'set-curr') { ctrl.setCurrency(el.value); renderModal(); }
  });

  modalBackdrop.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.id === 'set-music') audio.setMusicVol(Number(el.value) / 100);
    else if (el.id === 'set-sfx') audio.setSfxVol(Number(el.value) / 100);
  });

  // Wire top HUD & dock controls
  document.getElementById('btn-bet-down')!.addEventListener('click', () => ctrl.stepBet(-1));
  document.getElementById('btn-bet-up')!.addEventListener('click', () => ctrl.stepBet(1));
  document.getElementById('bet-readout')!.addEventListener('click', () => openModal('bets'));
  document.getElementById('btn-speed')!.addEventListener('click', () => ctrl.cycleSpeed());
  document.getElementById('btn-info')!.addEventListener('click', () => openModal('info'));
  document.getElementById('btn-settings')!.addEventListener('click', () => openModal('settings'));
  document.getElementById('btn-replay')!.addEventListener('click', () => openModal('replay'));
  document.getElementById('btn-sound')!.addEventListener('click', () => {
    audio.unlock();
    audio.setMuted(!audio.muted);
    renderUI(ctrl.state);
  });
  document.getElementById('rail-features-btn')!.addEventListener('click', () => openModal('features'));
  document.getElementById('mobile-feat-btn')!.addEventListener('click', () => openModal('features'));
  document.getElementById('rail-ante-btn')!.addEventListener('click', () => {
    ctrl.setMode(ctrl.state.mode === 'ante_forge' ? 'base' : 'ante_forge');
  });
  document.getElementById('btn-auto')!.addEventListener('click', () => {
    if (ctrl.state.autoplayRemaining !== null) ctrl.stopAutoplay();
    else openModal('autoplay');
  });
  document.getElementById('btn-spin')!.addEventListener('click', () => {
    if (ctrl.state.autoplayRemaining !== null) ctrl.stopAutoplay();
    else if (ctrl.state.busy) ctrl.requestSkipOrDismiss();
    else ctrl.spin();
  });
  document.getElementById('error-close')!.addEventListener('click', () => ctrl.clearError());
  fxOverlay.addEventListener('click', () => ctrl.requestSkipOrDismiss());
  canvas.addEventListener('click', () => {
    if (ctrl.state.busy) ctrl.requestSkipOrDismiss();
  });
  document.getElementById('replay-pause-btn')!.addEventListener('click', (e) => {
    const paused = ctrl.toggleReplayPause();
    (e.target as HTMLButtonElement).textContent = paused ? 'Resume' : 'Pause';
  });
  document.getElementById('replay-exit-btn')!.addEventListener('click', () => ctrl.stopReplay());

  // Stake Engine requirement: Spacebar mapped to Spin/Play button
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space') return;
    const splashHidden = document.getElementById('splash-screen')!.classList.contains('hidden');
    if (!splashHidden || activeModal !== 'none') return;
    e.preventDefault();
    if (ctrl.state.overlay.kind !== 'none' || ctrl.state.busy) {
      ctrl.requestSkipOrDismiss();
    } else if (ctrl.state.autoplayRemaining !== null) {
      ctrl.stopAutoplay();
    } else if (!ctrl.state.replaying) {
      ctrl.spin();
    }
  });
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

bootstrap();

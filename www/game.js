'use strict';

/* =========================================================================
   BOOSTLINE \u2014 Authentic Boost 2 Polygon Renderer
   Solid quad-mesh track with checkerboard tiles, flat/ridge track morphing,
   bright rectangular block/slab obstacles, floor chevron booster pads,
   and starry space background.
   ========================================================================= */

(function () {
  /* ---------------------------------------------------------------- utils */

  const TAU = Math.PI * 2;
  const PI = Math.PI;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const smooth = (t) => t * t * (3 - 2 * t);
  const hex = (h) => {
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  const wrapPI = (a) => ((((a + PI) % TAU) + TAU) % TAU) - PI;
  const angDiff = (a, b) => {
    let d = (a - b) % TAU;
    if (d > PI) d -= TAU;
    if (d < -PI) d += TAU;
    return Math.abs(d);
  };

  /* --------------------------------------------------------------- config */

  const CFG = {
    seg: 16,            // 16 flat panels around the track circumference
    ringSpacing: 1.1,   // length of each checkerboard tile in Z
    ringMax: 55,        // depth rings rendered
    zNear: 1.2,
    hitZ: 1.6,
    playerZ: 1.5,
    trialStart: 18,
    themeRun: 380,
  };
  const TR = 1.85;      // track radius
  const RANGE = (CFG.ringMax - 1) * CFG.ringSpacing;
  const FAR_Z = CFG.zNear + RANGE;

  /* --------------------------------------------------------------- themes */

  // Authentic Boost 2 color palettes for blocks and sky/tunnel highlights
  const THEMES = [
    {
      name: 'lime-orange',
      bg: hex('#020409'),
      tileA: hex('#f2f5f8'),
      tileB: hex('#d9e0e8'),
      grid: hex('#8b9bb0'),
      blocks: [hex('#ff2255'), hex('#ffaa00'), hex('#22dd44'), hex('#aa22ee'), hex('#00ccff')],
      boost: hex('#ff9900'),
    },
    {
      name: 'synth-violet',
      bg: hex('#05010a'),
      tileA: hex('#fbf4ff'),
      tileB: hex('#e2d0ef'),
      grid: hex('#9a7fae'),
      blocks: [hex('#ffea00'), hex('#ff0088'), hex('#00e5ff'), hex('#76ff03'), hex('#ff6d00')],
      boost: hex('#00e5ff'),
    },
    {
      name: 'cyber-cyan',
      bg: hex('#010709'),
      tileA: hex('#effbfa'),
      tileB: hex('#cae9e6'),
      grid: hex('#73a8a3'),
      blocks: [hex('#ff3366'), hex('#ffcc00'), hex('#9d00ff'), hex('#00ff66'), hex('#ff6600')],
      boost: hex('#00ffcc'),
    },
    {
      name: 'solar-gold',
      bg: hex('#090401'),
      tileA: hex('#fffaf2'),
      tileB: hex('#ebdcc8'),
      grid: hex('#af977a'),
      blocks: [hex('#00e5ff'), hex('#ff0055'), hex('#76ff03'), hex('#d500f9'), hex('#2979ff')],
      boost: hex('#ffdd00'),
    },
    {
      name: 'monochrome-red',
      bg: hex('#060608'),
      tileA: hex('#ffffff'),
      tileB: hex('#e2e2e6'),
      grid: hex('#888890'),
      blocks: [hex('#ff1744'), hex('#ffea00'), hex('#00e676'), hex('#651fff'), hex('#ff9100')],
      boost: hex('#ff1744'),
    }
  ];

  /* ----------------------------------------------------------------- state */

  const state = {
    screen: 'menu',
    mode: 'classic',
    travel: 0,
    dist: 0,
    speed: 13,
    boost: 0,
    slow: 1,
    rot: 0,
    rotTarget: 0,
    lastSafe: PI / 2,
    walls: [],
    wallCount: 0,
    nextSpawn: 0,
    chainExtra: 0,
    shield: false,
    timeLeft: CFG.trialStart,
    runTime: 0,
    gates: 0,
    crashes: 0,
    themeIdx: 0,
    shake: 0,
    flash: 0,
    flashCol: [255, 255, 255],
    particles: [],
    best: { classic: 0, survival: 0, trial: 0 },
    result: 0,
    newBest: false,
  };

  /* --------------------------------------------------------------- canvas */

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d', { alpha: false });
  let DPR = 1;
  let W = 0;
  let H = 0;
  let CX = 0;
  let CY = 0;
  let F = 1;
  let shakeX = 0;
  let shakeY = 0;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(320, window.innerWidth);
    H = Math.max(320, window.innerHeight);
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    CX = W * 0.5;
    CY = H * 0.46;
    F = 0.88 * Math.hypot(W, H);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }

  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 120));

  /* ---------------------------------------------------- track morph engine */

  // Morph cycle: Tube (1) -> Flat (0) -> Outside Ridge (-1) -> Flat (0) -> Tube (1)
  const MORPH_KEYS = [
    [0, 1],
    [520, 1],
    [800, 0],
    [1200, 0],
    [1480, -1],
    [1950, -1],
    [2230, 0],
    [2600, 0],
    [2880, 1],
  ];
  const MORPH_CYCLE = 2880;

  function morphG(zeta) {
    let t = zeta % MORPH_CYCLE;
    if (t < 0) t += MORPH_CYCLE;
    for (let i = 1; i < MORPH_KEYS.length; i++) {
      const a = MORPH_KEYS[i - 1];
      const b = MORPH_KEYS[i];
      if (t <= b[0]) return lerp(a[1], b[1], smooth((t - a[0]) / (b[0] - a[0])));
    }
    return 1;
  }

  const kappaAt = (zeta) => morphG(zeta) / TR;
  const playerR = () => clamp((H * 0.82 - CY) / (F / CFG.playerZ), 0.2, TR * 0.95);

  function curveX(z) {
    const t = clamp((z - 7) / 58, 0, 1);
    const k = t * t * (3 - 2 * t);
    return Math.sin(z * 0.026 + state.travel * 0.0038) * 2.6 * k;
  }

  function curveY(z) {
    const t = clamp((z - 7) / 58, 0, 1);
    const k = t * t * (3 - 2 * t);
    return Math.cos(z * 0.021 + state.travel * 0.0028) * 1.3 * k;
  }

  // 3D coordinate on the track surface or at elevation h above/inside it
  function surf3D(z, phi, h = 0) {
    const zz = Math.max(z, CFG.zNear * 0.85);
    const kp = kappaAt(state.travel + zz);
    const sl = phi * TR;
    const ks = kp * sl;
    let x, yd;
    if (Math.abs(kp) < 1e-3) {
      const k2 = ks * ks;
      x = -sl * (1 - k2 / 6) + h * ks;
      yd = TR - kp * sl * sl * 0.5 * (1 - k2 / 12) - h * (1 - k2 / 2);
    } else {
      const sn = Math.sin(ks);
      const cs = Math.cos(ks);
      x = -sn / kp + h * sn;
      yd = TR - (1 - cs) / kp - h * cs;
    }
    return [x, yd, zz];
  }

  function project(x, y, z) {
    const sc = F / z;
    return [CX + shakeX + (curveX(z) + x) * sc, CY + shakeY + (curveY(z) + y) * sc];
  }

  function surfProj(z, phi, h = 0) {
    const p = surf3D(z, phi, h);
    return project(p[0], p[1], p[2]);
  }

  /* ------------------------------------------------------------- starfield */

  const STARS = [];
  for (let i = 0; i < 180; i++) {
    STARS.push({
      th: rand(0, TAU),
      rad: rand(0.08, 0.98),
      size: rand(0.8, 2.4),
      alpha: rand(0.3, 0.9),
      twinkle: rand(1, 4),
    });
  }

  function drawStars() {
    const t = state.runTime;
    const maxR = Math.hypot(W, H) * 0.65;
    for (let i = 0; i < STARS.length; i++) {
      const st = STARS[i];
      const ang = st.th + state.rot * 0.15; // slow parallax rotation with steering
      const r = st.rad * maxR;
      const x = CX + Math.cos(ang) * r;
      const y = CY + Math.sin(ang) * r;
      const a = st.alpha * (0.65 + 0.35 * Math.sin(t * st.twinkle + i));
      ctx.fillStyle = `rgba(255,255,255,${a.toFixed(2)})`;
      ctx.fillRect(x - st.size * 0.5, y - st.size * 0.5, st.size, st.size);
    }
  }

  /* ---------------------------------------------------------------- audio */
const Sound = {
    ac: null,
    master: null,
    musicGain: null,
    sfxGain: null,
    noise: null,
    on: true,
    timer: null,
    nextT: 0,
    step: 0,
    engine: null,
    engineGain: null,
    engineFilter: null,

    init() {
      if (this.ac) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ac = new AC();
      } catch (e) {
        return;
      }
      this.master = this.ac.createGain();
      this.master.gain.value = this.on ? 0.8 : 0;
      this.master.connect(this.ac.destination);

      this.musicGain = this.ac.createGain();
      this.musicGain.gain.value = 0.2;
      this.musicGain.connect(this.master);

      this.sfxGain = this.ac.createGain();
      this.sfxGain.gain.value = 0.42;
      this.sfxGain.connect(this.master);

      const len = Math.floor(this.ac.sampleRate * 0.6);
      const buf = this.ac.createBuffer(1, len, this.ac.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noise = buf;

      this.startMusic();
    },

    resume() {
      if (this.ac && this.ac.state === 'suspended') this.ac.resume();
    },

    toggle() {
      this.on = !this.on;
      if (this.ac) this.master.gain.setTargetAtTime(this.on ? 0.8 : 0, this.ac.currentTime, 0.04);
      return this.on;
    },

    startMusic() {
      if (!this.ac || this.timer) return;
      this.nextT = this.ac.currentTime + 0.08;
      this.step = 0;
      this.timer = setInterval(() => this.schedule(), 60);
    },

    schedule() {
      if (!this.ac) return;
      const spb = 60 / 132 / 4;
      while (this.nextT < this.ac.currentTime + 0.24) {
        this.playStep(this.step, this.nextT);
        this.nextT += spb;
        this.step = (this.step + 1) % 64;
      }
    },

    env(gainNode, t, peak, dur, attack) {
      const g = gainNode.gain;
      g.setValueAtTime(0.0001, t);
      g.linearRampToValueAtTime(peak, t + attack);
      g.exponentialRampToValueAtTime(0.0001, t + dur);
    },

    playStep(s, t) {
      const ac = this.ac;
      if (!ac) return;

      if (s % 16 === 0 || s % 16 === 8) this.kick(t);
      if (s % 4 === 2) this.hat(t);
      if (s % 2 === 0) {
        const pat = [0, 0, 3, 0, 7, 0, 5, 3];
        const n = pat[(s / 2) % 8];
        this.bass(t, 55 * Math.pow(2, n / 12));
      }
      if (s % 16 === 14) this.blip(t, 440 * Math.pow(2, [0, 3, 7, 10, 12][(s >> 4) % 5] / 12));
    },

    kick(t) {
      const ac = this.ac;
      const o = ac.createOscillator();
      const g = ac.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(150, t);
      o.frequency.exponentialRampToValueAtTime(44, t + 0.14);
      this.env(g, t, 0.55, 0.22, 0.004);
      o.connect(g).connect(this.musicGain);
      o.start(t);
      o.stop(t + 0.24);
    },

    hat(t) {
      const ac = this.ac;
      const src = ac.createBufferSource();
      src.buffer = this.noise;
      const hp = ac.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 7200;
      const g = ac.createGain();
      this.env(g, t, 0.07, 0.06, 0.002);
      src.connect(hp).connect(g).connect(this.musicGain);
      src.start(t);
      src.stop(t + 0.08);
    },

    bass(t, freq) {
      const ac = this.ac;
      const o = ac.createOscillator();
      const f = ac.createBiquadFilter();
      const g = ac.createGain();
      o.type = 'sawtooth';
      o.frequency.value = freq;
      f.type = 'lowpass';
      f.frequency.setValueAtTime(680, t);
      f.frequency.exponentialRampToValueAtTime(220, t + 0.18);
      f.Q.value = 6;
      this.env(g, t, 0.2, 0.24, 0.006);
      o.connect(f).connect(g).connect(this.musicGain);
      o.start(t);
      o.stop(t + 0.26);
    },

    blip(t, freq) {
      const ac = this.ac;
      const o = ac.createOscillator();
      const g = ac.createGain();
      o.type = 'triangle';
      o.frequency.value = freq;
      this.env(g, t, 0.05, 0.4, 0.01);
      o.connect(g).connect(this.musicGain);
      o.start(t);
      o.stop(t + 0.42);
    },

    tone(freq, dur, type, peak, delay) {
      if (!this.ac) return;
      const t = this.ac.currentTime + (delay || 0);
      const o = this.ac.createOscillator();
      const g = this.ac.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t);
      this.env(g, t, peak, dur, 0.008);
      o.connect(g).connect(this.sfxGain);
      o.start(t);
      o.stop(t + dur + 0.05);
      return o;
    },

    noiseBurst(dur, freq, peak, delay) {
      if (!this.ac) return;
      const t = this.ac.currentTime + (delay || 0);
      const src = this.ac.createBufferSource();
      src.buffer = this.noise;
      const f = this.ac.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(freq, t);
      f.frequency.exponentialRampToValueAtTime(180, t + dur);
      const g = this.ac.createGain();
      this.env(g, t, peak, dur, 0.004);
      src.connect(f).connect(g).connect(this.sfxGain);
      src.start(t);
      src.stop(t + dur + 0.02);
    },

    gate() {
      this.tone(740, 0.16, 'sine', 0.3);
      this.tone(1110, 0.22, 'sine', 0.22, 0.07);
      this.noiseBurst(0.2, 5200, 0.1);
    },

    crash() {
      this.noiseBurst(0.5, 2400, 0.6);
      const o = this.tone(180, 0.5, 'sawtooth', 0.28);
      if (o) o.frequency.exponentialRampToValueAtTime(48, this.ac.currentTime + 0.45);
    },

    salvage() {
      this.tone(320, 0.18, 'triangle', 0.25);
      this.tone(210, 0.28, 'triangle', 0.18, 0.06);
    },

    click() {
      this.tone(520, 0.06, 'square', 0.12);
    },

    over() {
      this.tone(320, 0.3, 'sine', 0.24);
      this.tone(240, 0.42, 'sine', 0.2, 0.16);
      this.tone(160, 0.6, 'sine', 0.16, 0.34);
    },

    startEngine() {
      if (!this.ac || this.engine) return;
      const ac = this.ac;
      const o = ac.createOscillator();
      const f = ac.createBiquadFilter();
      const g = ac.createGain();
      o.type = 'sawtooth';
      o.frequency.value = 60;
      f.type = 'lowpass';
      f.frequency.value = 240;
      f.Q.value = 3;
      g.gain.value = 0.0001;
      g.gain.setTargetAtTime(0.05, ac.currentTime, 0.4);
      o.connect(f).connect(g).connect(this.master);
      o.start();
      this.engine = o;
      this.engineGain = g;
      this.engineFilter = f;
    },

    setEngine(speed) {
      if (!this.ac || !this.engine) return;
      const t = this.ac.currentTime;
      this.engine.frequency.setTargetAtTime(44 + speed * 2.6, t, 0.12);
      this.engineFilter.frequency.setTargetAtTime(200 + speed * 11, t, 0.12);
    },

    stopEngine() {
      if (!this.engine) return;
      const g = this.engineGain;
      const o = this.engine;
      g.gain.setTargetAtTime(0.0001, this.ac.currentTime, 0.1);
      setTimeout(() => {
        try {
          o.stop();
        } catch (e) {
          /* noop */
        }
      }, 350);
      this.engine = null;
      this.engineGain = null;
      this.engineFilter = null;
    },
  };

  

  /* --------------------------------------------------------- mode injection */

  (function addClassicMode() {
    const modes = document.querySelector('.modes');
    const src = document.querySelector('.mode[data-mode="survival"]');
    if (!modes || !src || document.getElementById('bestClassic')) return;
    const el = src.cloneNode(true);
    el.dataset.mode = 'classic';
    el.querySelector('.mode__name').textContent = '\u041a\u043b\u0430\u0441\u0441\u0438\u043a\u0430';
    const b = el.querySelector('.mode__best b');
    b.id = 'bestClassic';
    el.querySelector('.mode__desc').textContent =
      '\u0411\u0435\u0437 \u0442\u0430\u0439\u043c\u0435\u0440\u0430. \u0423\u0434\u0430\u0440 \u0431\u0435\u0437 \u0449\u0438\u0442\u0430 \u2014 \u043a\u043e\u043d\u0435\u0446 \u0437\u0430\u0435\u0437\u0434\u0430, \u0431\u0443\u0441\u0442\u044b \u0434\u0430\u044e\u0442 \u0449\u0438\u0442 \u0438 \u0443\u0441\u043a\u043e\u0440\u0435\u043d\u0438\u0435.';
    modes.insertBefore(el, modes.firstChild);
    src.style.gridColumn = '1 / -1';
    src.querySelector('.mode__desc').textContent =
      '\u0411\u0435\u0437 \u0431\u0443\u0441\u0442\u043e\u0432. \u0421\u043a\u043e\u0440\u043e\u0441\u0442\u044c \u0440\u0430\u0441\u0442\u0451\u0442 \u0431\u044b\u0441\u0442\u0440\u0435\u0435, \u043f\u0440\u0435\u043f\u044f\u0442\u0441\u0442\u0432\u0438\u0439 \u0431\u043e\u043b\u044c\u0448\u0435. \u041e\u0434\u0438\u043d \u0443\u0434\u0430\u0440 \u2014 \u043a\u043e\u043d\u0435\u0446.';
  })();

  /* ------------------------------------------------------------------- ui */

  const ui = {
    hud: document.getElementById('hud'),
    dist: document.getElementById('hudDist'),
    speed: document.getElementById('hudSpeed'),
    timer: document.getElementById('hudTimer'),
    timerVal: document.getElementById('hudTimerVal'),
    shield: document.getElementById('hudShield'),
    menu: document.getElementById('menu'),
    pause: document.getElementById('pause'),
    over: document.getElementById('gameover'),
    overEyebrow: document.getElementById('overEyebrow'),
    overTitle: document.getElementById('overTitle'),
    overDist: document.getElementById('overDist'),
    overBest: document.getElementById('overBest'),
    overNote: document.getElementById('overNote'),
    bestSurvival: document.getElementById('bestSurvival'),
    bestClassic: document.getElementById('bestClassic'),
    bestTrial: document.getElementById('bestTrial'),
    soundBtn: document.getElementById('soundBtn'),
    debug: document.getElementById('fps'),
    lastDist: -1,
    lastSpeed: -1,
    lastTimer: '',
  };

  const show = (el, on) => el && el.classList.toggle('is-hidden', !on);

  function difficulty() {
    return clamp((state.travel * (state.mode === 'survival' ? 1.5 : 1)) / 2400, 0, 1);
  }

  /* ------------------------------------------------- rectangular block obstacles */

  // Block definitions: authentic Boost 2 solid rectangular slabs on track lanes
  // Each slab has width in radians around track and height above surface
  function spawnWall(z) {
    const d = difficulty();
    const isGate = state.mode !== 'survival' && state.wallCount > 0 && state.wallCount % 4 === 3;

    // determine safe clear lane
    let safe;
    if (state.wallCount === 0) safe = PI / 2;
    else safe = state.lastSafe + rand(-1.5, 1.5);
    state.lastSafe = safe;

    const theme = THEMES[state.themeIdx];
    const colList = theme.blocks;
    const blockColor = colList[Math.floor(Math.random() * colList.length)];

    const blocks = [];

    if (isGate) {
      // Booster chevron gate
      blocks.push({
        type: 'boost',
        phi: safe,
        w: 0.38,
        len: 2.2,
        col: theme.boost,
      });
    } else {
      // Obstacle slab pattern
      const p = Math.random();
      if (p < 0.35) {
        // Single wide central slab blocking opposite direction
        blocks.push({
          type: 'slab',
          phi: safe + PI,
          w: lerp(0.55, 0.82, d),
          h: lerp(0.45, 0.72, d),
          len: 1.1,
          col: blockColor,
        });
      } else if (p < 0.7) {
        // Twin flanking slabs
        const offset = lerp(0.85, 0.65, d);
        blocks.push(
          {
            type: 'slab',
            phi: safe + offset,
            w: lerp(0.45, 0.65, d),
            h: lerp(0.4, 0.65, d),
            len: 1.1,
            col: blockColor,
          },
          {
            type: 'slab',
            phi: safe - offset,
            w: lerp(0.45, 0.65, d),
            h: lerp(0.4, 0.65, d),
            len: 1.1,
            col: colList[(Math.floor(Math.random() * colList.length) + 1) % colList.length],
          }
        );
      } else {
        // Multi-block barrier (3 staggered slabs leaving only the safe lane open)
        [-1.3, PI, 1.3].forEach((off, idx) => {
          blocks.push({
            type: 'slab',
            phi: safe + off,
            w: 0.48,
            h: lerp(0.38, 0.65, d),
            len: 1.1,
            col: colList[idx % colList.length],
          });
        });
      }
    }

    state.walls.push({
      z,
      safe,
      gw: 0.44,
      gate: isGate,
      done: false,
      blocks,
    });
    state.wallCount++;
  }

  function intervalFor() {
    const t = clamp(state.travel / 2000, 0, 1);
    const sec = lerp(1.4, 0.85, t) * (state.mode === 'survival' ? 0.82 : 1);
    return Math.max(9, state.speed * sec);
  }

  /* ----------------------------------------------------------- game loop actions */

  function startGame(mode) {
    Sound.init();
    Sound.resume();
    Sound.startEngine();
    enableTilt();
    tilt.zero = tilt.val;
    state.mode = mode;
    state.screen = 'playing';
    state.travel = 0;
    state.dist = 0;
    state.runTime = 0;
    state.speed = 12;
    state.boost = 0;
    state.slow = 1;
    state.rot = 0;
    state.rotTarget = 0;
    state.lastSafe = PI / 2;
    state.walls.length = 0;
    state.chainExtra = 0;
    state.wallCount = 0;
    state.nextSpawn = 18;
    state.shield = false;
    state.timeLeft = CFG.trialStart;
    state.gates = 0;
    state.crashes = 0;
    state.themeIdx = 0;
    state.shake = 0;
    state.flash = 0.35;
    state.flashCol = [255, 255, 255];
    state.newBest = false;

    show(ui.menu, false);
    show(ui.pause, false);
    show(ui.over, false);
    show(ui.hud, true);
    show(ui.timer, state.mode === 'trial');

    ui.lastDist = -1;
    ui.lastSpeed = -1;
    ui.lastTimer = '';
  }

  function pauseGame() {
    if (state.screen !== 'playing') return;
    state.screen = 'paused';
    show(ui.pause, true);
    Sound.click();
    Sound.stopEngine();
  }

  function resumeGame() {
    if (state.screen !== 'paused') return;
    state.screen = 'playing';
    show(ui.pause, false);
    Sound.resume();
    Sound.startEngine();
  }

  function toMenu() {
    state.screen = 'menu';
    state.walls.length = 0;
    state.particles.length = 0;
    show(ui.menu, true);
    show(ui.pause, false);
    show(ui.over, false);
    show(ui.hud, false);
    Sound.stopEngine();
    updateBestLabels();
  }

  function endGame() {
    if (state.screen === 'over') return;
    state.screen = 'over';
    state.result = Math.floor(state.dist);
    const key = state.mode;
    if (state.result > (state.best[key] || 0)) {
      state.best[key] = state.result;
      state.newBest = true;
    }
    state.flash = 0.5;
    state.flashCol = [255, 255, 255];
    Sound.stopEngine();
    Sound.over();

    ui.overEyebrow.textContent = '\u0417\u0430\u0435\u0437\u0434 \u043e\u043a\u043e\u043d\u0447\u0435\u043d';
    ui.overTitle.textContent = state.mode === 'trial' ? '\u0412\u0440\u0435\u043c\u044f \u0432\u044b\u0448\u043b\u043e' : '\u0421\u0442\u043e\u043b\u043a\u043d\u043e\u0432\u0435\u043d\u0438\u0435';
    ui.overDist.textContent = state.result.toLocaleString('ru-RU');
    ui.overBest.textContent = (state.best[key] || 0).toLocaleString('ru-RU');
    const diff = (state.best[key] || 0) - state.result;
    ui.overNote.textContent = state.newBest
      ? '\u041d\u043e\u0432\u044b\u0439 \u0440\u0435\u043a\u043e\u0440\u0434'
      : diff > 0
        ? `\u0434\u043e \u0440\u0435\u043a\u043e\u0440\u0434\u0430 ${diff.toLocaleString('ru-RU')} \u043c`
        : '';
    show(ui.over, true);
    show(ui.hud, false);
    updateBestLabels();
  }

  function updateBestLabels() {
    ui.bestSurvival.textContent = state.best.survival.toLocaleString('ru-RU');
    if (ui.bestClassic) ui.bestClassic.textContent = state.best.classic.toLocaleString('ru-RU');
    ui.bestTrial.textContent = state.best.trial.toLocaleString('ru-RU');
    try {
      localStorage.setItem('boostline-best', JSON.stringify(state.best));
    } catch (err) {
      /* noop */
    }
  }

  function shake(amount) {
    state.shake = Math.max(state.shake, amount);
  }

  function flash(amount, col) {
    state.flash = Math.max(state.flash, amount);
    if (col) state.flashCol = col;
  }

  function burst(x, y, col, count, power) {
    for (let i = 0; i < count; i++) {
      const a = rand(0, TAU);
      const sp = rand(0.25, 1) * power;
      state.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: rand(0.35, 0.8),
        max: 0.8,
        col,
        size: rand(2, 5),
      });
    }
  }

  function collectGate(wall) {
    state.shield = true;
    state.boost = 1;
    state.gates++;
    if (state.mode === 'trial') state.timeLeft = Math.min(state.timeLeft + 3.4, 99);
    const px = CX + shakeX;
    const py = CY + shakeY + playerR() * (F / CFG.playerZ);
    burst(px, py, THEMES[state.themeIdx].boost, 20, 280);
    flash(0.28, THEMES[state.themeIdx].boost);
    Sound.gate();
  }

  function onHit(wall) {
    state.crashes++;
    shake(18);
    const px = CX + shakeX;
    const py = CY + shakeY + playerR() * (F / CFG.playerZ);
    burst(px, py, [255, 255, 255], 30, 360);
    Sound.crash();

    if (state.shield) {
      state.shield = false;
      state.slow = 0.65;
      flash(0.4, [255, 255, 255]);
      Sound.salvage();
      if (state.mode === 'trial') {
        state.timeLeft -= 1.2;
        if (state.timeLeft <= 0) {
          state.timeLeft = 0;
          endGame();
        }
      }
      return;
    }

    if (state.mode !== 'trial') {
      endGame();
      return;
    }

    state.slow = 0.5;
    state.timeLeft -= 3.5;
    flash(0.6, [255, 63, 109]);
    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      endGame();
    }
  }

  /* ---------------------------------------------------------------- update */

  function step(dt) {
    state.shake *= Math.exp(-dt * 7);
    if (state.shake < 0.2) state.shake = 0;
    state.flash = Math.max(0, state.flash - dt * 2.2);

    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        state.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.95;
      p.vy *= 0.95;
    }

    if (state.screen === 'menu') {
      state.travel += 9 * dt;
      state.dist = state.travel * 4;
      return;
    }
    if (state.screen !== 'playing') return;

    const t = clamp(state.runTime / 44, 0, 1);
    const base = state.mode === 'survival' ? lerp(14, 42, clamp(state.runTime / 36, 0, 1)) : lerp(12, 34, t);
    state.boost = Math.max(0, state.boost - dt / 2.4);
    state.slow = Math.min(1, state.slow + dt * 0.85);
    state.speed = base * (1 + 0.8 * state.boost) * state.slow;
    state.travel += state.speed * dt;
    state.dist = state.travel * 4;
    state.runTime += dt;

    // Theme shift with bright flash like original
    const targetTheme = Math.floor(state.travel / CFG.themeRun) % THEMES.length;
    if (targetTheme !== state.themeIdx) {
      state.themeIdx = targetTheme;
      flash(0.45, [255, 255, 255]); // Signature white theme-change flash
    }

    // steering
    let dir = 0;
    if (keys.left) dir -= 1;
    if (keys.right) dir += 1;

    let rate;
    if (tilt.ok) {
      const tv = tilt.val - tilt.zero;
      rate = clamp(Math.sign(tv) * Math.max(0, Math.abs(tv) - 0.06) * 7.2, -5.8, 5.8);
    } else {
      rate = dir * 3.2 + pointerRate.v;
    }
    state.rotTarget += rate * dt;
    state.rot += (state.rotTarget - state.rot) * Math.min(1, dt * 14);

    // walls & obstacles collision
    for (let i = 0; i < state.walls.length; i++) {
      const w = state.walls[i];
      w.z -= state.speed * dt;
      if (w.done || w.z > CFG.hitZ) continue;
      w.done = true;

      const pLocal = wrapPI(PI / 2 - state.rot);

      if (w.gate) {
        // booster pad check
        if (angDiff(w.safe, pLocal) < w.gw) {
          collectGate(w);
        }
      } else {
        // obstacle blocks collision
        let hit = false;
        for (const bl of w.blocks) {
          if (angDiff(wrapPI(bl.phi), pLocal) < bl.w + 0.08) {
            hit = true;
            break;
          }
        }
        if (hit) onHit(w);
      }
    }
    while (state.walls.length && state.walls[0].z < CFG.hitZ - 6) state.walls.shift();

    if (state.travel > state.nextSpawn) {
      spawnWall(FAR_Z);
      state.nextSpawn = state.travel + intervalFor() + (state.chainExtra || 0);
      state.chainExtra = 0;
    }

    if (state.mode === 'trial') {
      state.timeLeft -= dt;
      if (state.timeLeft <= 0) {
        state.timeLeft = 0;
        endGame();
      }
    }

    Sound.setEngine(state.speed);
    syncHud();
  }

  function syncHud() {
    const d = Math.floor(state.dist);
    if (d !== ui.lastDist) {
      ui.lastDist = d;
      ui.dist.textContent = d.toLocaleString('ru-RU');
    }
    const sp = Math.round(state.speed * 11);
    if (sp !== ui.lastSpeed) {
      ui.lastSpeed = sp;
      ui.speed.textContent = sp;
    }
    if (state.mode === 'trial') {
      const val = state.timeLeft.toFixed(1);
      if (val !== ui.lastTimer) {
        ui.lastTimer = val;
        ui.timerVal.textContent = val;
        ui.timer.classList.toggle('is-low', state.timeLeft < 5.5);
      }
    }
    ui.shield.classList.toggle('is-hidden', !state.shield);
  }

  /* ------------------------------------------------ solid polygon renderer */

  // Draw continuous polygonal checkerboard mesh for the track
  function drawSolidTrack(theme) {
    const near = CFG.zNear;
    const scroll = state.travel % CFG.ringSpacing;
    const tileBaseIdx = Math.floor(state.travel / CFG.ringSpacing);

    // Precalculate grid vertices for rings
    const vRings = [];
    const numRings = CFG.ringMax;
    for (let k = 0; k < numRings; k++) {
      const z = near + k * CFG.ringSpacing - scroll;
      if (z < near * 0.85) continue;
      const ringPts = [];
      for (let s = 0; s <= CFG.seg; s++) {
        const phi = wrapPI(-PI + (s / CFG.seg) * TAU + state.rot);
        ringPts.push(surfProj(z, phi, 0));
      }
      vRings.push({ z, pts: ringPts, ringIdx: tileBaseIdx + k });
    }

    // Draw solid quads back to front
    for (let k = vRings.length - 2; k >= 0; k--) {
      const r0 = vRings[k];
      const r1 = vRings[k + 1];
      const zMid = (r0.z + r1.z) * 0.5;
      const depthFade = clamp(1 - (zMid - near) / RANGE, 0, 1);
      if (depthFade <= 0.01) continue;

      for (let s = 0; s < CFG.seg; s++) {
        const p00 = r0.pts[s];
        const p01 = r0.pts[s + 1];
        const p11 = r1.pts[s + 1];
        const p10 = r1.pts[s];

        // Checkerboard alternating color
        const isA = (r0.ringIdx + s) % 2 === 0;
        const baseCol = isA ? theme.tileA : theme.tileB;
        // Fog mix with background at far distance
        const quadCol = mix(theme.bg, baseCol, depthFade * 0.95);

        ctx.beginPath();
        ctx.moveTo(p00[0], p00[1]);
        ctx.lineTo(p01[0], p01[1]);
        ctx.lineTo(p11[0], p11[1]);
        ctx.lineTo(p10[0], p10[1]);
        ctx.closePath();

        ctx.fillStyle = rgba(quadCol, 1);
        ctx.fill();

        // Subtle tile seam border
        ctx.strokeStyle = rgba(mix(theme.bg, theme.grid, depthFade), 0.45);
        ctx.lineWidth = clamp(1.6 * (near / zMid), 0.4, 1.8);
        ctx.stroke();
      }
    }
  }

  // Draw 3D solid rectangular slabs and booster chevron pads
  function drawObstacleBlocks(theme) {
    // Sort all blocks from all active walls by depth z descending (painters algorithm)
    const renderItems = [];
    for (let i = 0; i < state.walls.length; i++) {
      const w = state.walls[i];
      if (w.z < CFG.zNear * 0.8 || w.z > FAR_Z + 4) continue;
      for (const bl of w.blocks) {
        renderItems.push({ w, bl, z: w.z });
      }
    }
    renderItems.sort((a, b) => b.z - a.z);

    for (const item of renderItems) {
      const bl = item.bl;
      const z0 = item.z;
      const z1 = z0 + (bl.len || 1.1);
      const phiC = wrapPI(bl.phi + state.rot - PI / 2);
      const hw = bl.w;
      const h = bl.h || 0.55;

      if (bl.type === 'boost') {
        // Flat floor booster chevron pad
        const p0 = surfProj(z0, phiC - hw, 0.02);
        const p1 = surfProj(z0, phiC + hw, 0.02);
        const p2 = surfProj(z1, phiC + hw, 0.02);
        const p3 = surfProj(z1, phiC - hw, 0.02);

        ctx.beginPath();
        ctx.moveTo(p0[0], p0[1]);
        ctx.lineTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
        ctx.lineTo(p3[0], p3[1]);
        ctx.closePath();
        ctx.fillStyle = rgba(bl.col, 0.35);
        ctx.fill();
        ctx.strokeStyle = rgba(bl.col, 0.95);
        ctx.lineWidth = clamp(2.4 * (CFG.zNear / z0), 1, 3.5);
        ctx.stroke();

        // Animated neon chevron arrows
        const off = (state.travel * 0.6) % 1.0;
        ctx.lineCap = 'round';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = clamp(2.2 * (CFG.zNear / z0), 1, 3);
        for (let t = 0; t < 3; t++) {
          const zc = z0 + 0.3 + t * 0.7 + off;
          if (zc > z1) continue;
          const qL = surfProj(zc - 0.25, phiC - hw * 0.7, 0.03);
          const qM = surfProj(zc + 0.1, phiC, 0.03);
          const qR = surfProj(zc - 0.25, phiC + hw * 0.7, 0.03);
          ctx.beginPath();
          ctx.moveTo(qL[0], qL[1]);
          ctx.lineTo(qM[0], qM[1]);
          ctx.lineTo(qR[0], qR[1]);
          ctx.stroke();
        }
        continue;
      }

      // 3D solid rectangular slab block
      // 8 vertices: front (z0) and back (z1), bottom (h=0) and top (h)
      const fBL = surfProj(z0, phiC - hw, 0.01);
      const fBR = surfProj(z0, phiC + hw, 0.01);
      const fTL = surfProj(z0, phiC - hw, h);
      const fTR = surfProj(z0, phiC + hw, h);

      const bBL = surfProj(z1, phiC - hw, 0.01);
      const bBR = surfProj(z1, phiC + hw, 0.01);
      const bTL = surfProj(z1, phiC - hw, h);
      const bTR = surfProj(z1, phiC + hw, h);

      const col = bl.col;
      const topCol = mix(col, [255, 255, 255], 0.3);
      const sideCol = mix(col, [0, 0, 0], 0.22);
      const frontCol = col;

      // Top face
      ctx.beginPath();
      ctx.moveTo(fTL[0], fTL[1]);
      ctx.lineTo(fTR[0], fTR[1]);
      ctx.lineTo(bTR[0], bTR[1]);
      ctx.lineTo(bTL[0], bTL[1]);
      ctx.closePath();
      ctx.fillStyle = rgba(topCol, 1);
      ctx.fill();

      // Left face
      ctx.beginPath();
      ctx.moveTo(fBL[0], fBL[1]);
      ctx.lineTo(fTL[0], fTL[1]);
      ctx.lineTo(bTL[0], bTL[1]);
      ctx.lineTo(bBL[0], bBL[1]);
      ctx.closePath();
      ctx.fillStyle = rgba(sideCol, 1);
      ctx.fill();

      // Right face
      ctx.beginPath();
      ctx.moveTo(fBR[0], fBR[1]);
      ctx.lineTo(fTR[0], fTR[1]);
      ctx.lineTo(bTR[0], bTR[1]);
      ctx.lineTo(bBR[0], bBR[1]);
      ctx.closePath();
      ctx.fillStyle = rgba(sideCol, 1);
      ctx.fill();

      // Front face
      ctx.beginPath();
      ctx.moveTo(fBL[0], fBL[1]);
      ctx.lineTo(fBR[0], fBR[1]);
      ctx.lineTo(fTR[0], fTR[1]);
      ctx.lineTo(fTL[0], fTL[1]);
      ctx.closePath();
      ctx.fillStyle = rgba(frontCol, 1);
      ctx.fill();

      // Crisp block edge outline
      ctx.strokeStyle = rgba(mix(col, [255, 255, 255], 0.5), 0.9);
      ctx.lineWidth = clamp(2.2 * (CFG.zNear / z0), 0.8, 2.8);
      ctx.stroke();
    }
  }

  /* ------------------------------------------------- player & authentic HUD */

  function drawPlayer() {
    const s = F / CFG.playerZ;
    const x = CX + shakeX + curveX(CFG.playerZ) * s;
    const y = CY + shakeY + (curveY(CFG.playerZ) + playerR()) * s;

    ctx.save();
    ctx.translate(x, y);

    // Glowing shield bubble
    if (state.shield) {
      ctx.beginPath();
      ctx.arc(0, 0, 22 + Math.sin(state.travel * 4) * 2, 0, TAU);
      ctx.strokeStyle = 'rgba(0, 229, 255, 0.95)';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.fillStyle = 'rgba(0, 229, 255, 0.12)';
      ctx.fill();
    }

    // Sleek white & neon player racer diamond
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(8.5, 0);
    ctx.lineTo(0, 11);
    ctx.lineTo(-8.5, 0);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = 'rgba(20, 20, 25, 0.85)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.restore();
  }

  function drawBoost2HUD() {
    if (state.screen !== 'playing') return;

    // Top center: Boost Chevrons >>>
    const boostActive = state.boost > 0.05;
    const chevCount = 3;
    const chW = 16;
    const chH = 12;
    const chGap = 8;
    const startX = CX - ((chevCount - 1) * (chW + chGap)) * 0.5;
    const topY = 28;

    for (let i = 0; i < chevCount; i++) {
      const cx = startX + i * (chW + chGap);
      ctx.beginPath();
      ctx.moveTo(cx - chW * 0.5, topY - chH * 0.5);
      ctx.lineTo(cx, topY);
      ctx.lineTo(cx - chW * 0.5, topY + chH * 0.5);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = boostActive
        ? ((Math.floor(state.runTime * 12) + i) % 2 === 0 ? '#ffea00' : '#ff9100')
        : 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 3.5;
      ctx.stroke();
    }

    // Top center: Digital Timer (for time trial)
    if (state.mode === 'trial') {
      const m = Math.floor(state.timeLeft / 60);
      const s = Math.floor(state.timeLeft % 60);
      const timerStr = `${m}:${s < 10 ? '0' : ''}${s}`;
      ctx.font = '700 24px monospace, "JetBrains Mono"';
      ctx.textAlign = 'center';
      ctx.fillStyle = state.timeLeft < 5.5 ? '#ff2255' : '#ffffff';
      ctx.fillText(timerStr, CX, topY + 30);
    }

    // Bottom left: Stencil digital score (Boost 2 signature)
    const scoreVal = Math.floor(state.dist);
    ctx.font = '800 36px monospace, "JetBrains Mono"';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
    ctx.shadowBlur = 6;
    ctx.fillText(scoreVal.toString(), 28, H - 32);
    ctx.shadowBlur = 0;
  }

  function drawParticles() {
    for (let i = 0; i < state.particles.length; i++) {
      const p = state.particles[i];
      const a = clamp(p.life / p.max, 0, 1);
      ctx.globalAlpha = a;
      ctx.fillStyle = rgba(p.col, 1);
      const sz = p.size * a;
      ctx.fillRect(p.x - sz * 0.5, p.y - sz * 0.5, sz, sz);
    }
    ctx.globalAlpha = 1;
  }

  function render() {
    const theme = THEMES[state.themeIdx];

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = rgba(theme.bg, 1);
    ctx.fillRect(0, 0, W, H);

    shakeX = state.shake ? rand(-1, 1) * state.shake : 0;
    shakeY = state.shake ? rand(-1, 1) * state.shake : 0;

    // 1. Starry space background
    drawStars();

    // 2. Continuous polygonal checkerboard track
    drawSolidTrack(theme);

    // 3. Rectangular slab obstacle blocks & booster pads
    drawObstacleBlocks(theme);

    // 4. Player & particles
    if (state.screen !== 'menu') drawPlayer();
    drawParticles();

    // 5. Authentic Boost 2 HUD
    drawBoost2HUD();

    // Signature flash
    if (state.flash > 0.002) {
      ctx.globalAlpha = clamp(state.flash, 0, 1) * 0.7;
      ctx.fillStyle = rgba(state.flashCol, 1);
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  }

  /* ----------------------------------------------------------------- input */

  const keys = { left: false, right: false };
  const tilt = { ok: false, val: 0, zero: 0, f: 0 };
  const pointerRate = { v: 0 };

  function onOrient(e) {
    if (e.gamma == null && e.beta == null) return;
    const ang = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    const a = ((ang % 360) + 360) % 360;
    let v;
    if (a === 90) v = e.beta || 0;
    else if (a === 270) v = -(e.beta || 0);
    else if (a === 180) v = -(e.gamma || 0);
    else v = e.gamma || 0;
    v = clamp(v, -80, 80) * (PI / 180);
    if (!tilt.ok) {
      tilt.ok = true;
      tilt.f = v;
      tilt.zero = v;
    }
    tilt.f += (v - tilt.f) * 0.35;
    tilt.val = tilt.f;
  }

  function enableTilt() {
    if (tilt.bound) return;
    const DO = window.DeviceOrientationEvent;
    const bind = () => {
      tilt.bound = true;
      window.addEventListener('deviceorientation', onOrient);
    };
    if (DO && typeof DO.requestPermission === 'function') {
      DO.requestPermission().then((r) => r === 'granted' && bind()).catch(() => {});
    } else if (DO) {
      bind();
    }
  }

  const drag = { active: false, id: -1, x: 0, p: 0 };

  window.addEventListener(
    'keydown',
    (e) => {
      Sound.init();
      Sound.resume();
      switch (e.code) {
        case 'ArrowLeft':
        case 'KeyA':
          keys.left = true;
          e.preventDefault();
          break;
        case 'ArrowRight':
        case 'KeyD':
          keys.right = true;
          e.preventDefault();
          break;
        case 'KeyP':
        case 'Escape':
          if (state.screen === 'playing') pauseGame();
          else if (state.screen === 'paused') resumeGame();
          e.preventDefault();
          break;
        case 'KeyM':
          toggleSound();
          break;
        case 'Enter':
        case 'Space':
          if (state.screen === 'menu') startGame('classic');
          else if (state.screen === 'over') startGame(state.mode);
          e.preventDefault();
          break;
      }
    },
    { passive: false },
  );

  window.addEventListener('keyup', (e) => {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.left = false;
    if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.right = false;
  });

  canvas.addEventListener('pointerdown', (e) => {
    Sound.init();
    Sound.resume();
    if (state.screen !== 'playing') return;
    if (tilt.ok) return;
    if (e.pointerType === 'mouse') {
      setFromMouse(e.clientX);
      return;
    }
    drag.active = true;
    drag.id = e.pointerId;
    drag.x = e.clientX;
    drag.p = state.rotTarget;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (err) {
      /* noop */
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (state.screen !== 'playing' || tilt.ok) return;
    if (drag.active && e.pointerId === drag.id) {
      const dx = e.clientX - drag.x;
      pointerRate.v = clamp(dx / (W * 0.2), -1, 1) * 3.5;
    } else if (e.pointerType === 'mouse') {
      setFromMouse(e.clientX);
    }
  });

  function setFromMouse(clientX) {
    const nx = clamp((clientX - CX) / (0.4 * W), -1, 1);
    pointerRate.v = Math.abs(nx) < 0.08 ? 0 : nx * 3.5;
  }

  function releasePointer() {
    drag.active = false;
    drag.id = -1;
    pointerRate.v = 0;
  }
  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', releasePointer);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  /* ------------------------------------------------------------- ui wiring */

  document.querySelectorAll('.mode').forEach((btn) => {
    btn.addEventListener('click', () => {
      Sound.init();
      Sound.resume();
      Sound.click();
      startGame(btn.dataset.mode);
    });
  });

  document.getElementById('pauseBtn').addEventListener('click', pauseGame);
  document.getElementById('resumeBtn').addEventListener('click', resumeGame);
  document.getElementById('quitBtn').addEventListener('click', toMenu);
  document.getElementById('againBtn').addEventListener('click', () => startGame(state.mode));
  document.getElementById('menuBtn').addEventListener('click', toMenu);

  function toggleSound() {
    Sound.init();
    const on = Sound.toggle();
    ui.soundBtn.setAttribute('aria-pressed', String(on));
    ui.soundBtn.setAttribute('aria-label', on ? '\u0417\u0432\u0443\u043a \u0432\u043a\u043b\u044e\u0447\u0451\u043d' : '\u0417\u0432\u0443\u043a \u0432\u044b\u043a\u043b\u044e\u0447\u0451\u043d');
  }
  ui.soundBtn.addEventListener('click', toggleSound);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.screen === 'playing') pauseGame();
  });

  /* ------------------------------------------------------------------ loop */

  let last = performance.now();
  let acc = 0;
  let frames = 0;
  let fpsT = last;
  let fps = 60;

  function updateDebug(dt) {
    frames++;
    const now = performance.now();
    if (now - fpsT > 500) {
      fps = (frames * 1000) / (now - fpsT);
      frames = 0;
      fpsT = now;
      ui.debug.textContent = `FPS ${fps.toFixed(0)}`;
    }
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.08);
    last = now;
    acc += dt;
    let guard = 0;
    if (!window.__freeze) {
      while (acc >= 1 / 60 && guard < 6) {
        step(1 / 60);
        acc -= 1 / 60;
        guard++;
      }
    }
    if (guard === 6) acc = 0;
    render();
    updateDebug(dt);
  }

  /* ------------------------------------------------------------------ boot */

  try {
    const saved = JSON.parse(localStorage.getItem('boostline-best') || 'null');
    if (saved) Object.assign(state.best, saved);
  } catch (err) {
    /* noop */
  }

  resize();
  updateBestLabels();
  requestAnimationFrame(frame);

  /* --------------------------------------------------------- test hooks */

  window.advanceTime = function (ms) {
    const steps = Math.max(1, Math.round(ms / (1000 / 60)));
    for (let i = 0; i < steps; i++) {
      step(1 / 60);
    }
    render();
  };

  window.render_game_to_text = function () {
    return JSON.stringify({
      screen: state.screen,
      mode: state.mode,
      distance_m: Math.floor(state.dist),
      speed: Math.round(state.speed * 11),
      t: Number(state.runTime.toFixed(2)),
      shield: state.shield,
      boost: Number(state.boost.toFixed(2)),
      time_left: state.mode === 'trial' ? Number(state.timeLeft.toFixed(2)) : null,
      best: state.best,
      rotation: Number(state.rot.toFixed(3)),
    });
  };

  window.__boostline = { tilt, state, CFG, startGame, toMenu };
})();

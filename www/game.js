'use strict';

/* =========================================================================
   BOOSTLINE \u2014 tunnel racer
   Pseudo-3D tunnel renderer on a 2D canvas. Everything is projected from a
   single pinhole camera; nothing is pre-rendered.
   ========================================================================= */

(function () {
  /* ---------------------------------------------------------------- utils */

  const TAU = Math.PI * 2;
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

  /* --------------------------------------------------------------- config */

  const CFG = {
    seg: 24,
    zNear: 1.55,
    ringSpacing: 0.72,
    ringMax: 104,
    hitZ: 1.72,
    playerZ: 1.5,
    playerY: 0.42,
    trialStart: 16,
    themeRun: 430,
  };
  const RANGE = (CFG.ringMax - 1) * CFG.ringSpacing;
  const FAR_Z = CFG.zNear + RANGE;
  const NB = 12;

  /* -------------------------------------------------- tunnel cross-section */

  const SQ_N = 2;
  const CROSS = new Float32Array(CFG.seg * 2);
  for (let i = 0; i < CFG.seg; i++) {
    const th = (i / CFG.seg) * TAU;
    const c = Math.cos(th);
    const s = Math.sin(th);
    const r = 1 / Math.pow(Math.pow(Math.abs(c), SQ_N) + Math.pow(Math.abs(s), SQ_N), 1 / SQ_N);
    CROSS[i * 2] = c * r;
    CROSS[i * 2 + 1] = s * r;
  }

  const tubeY = (x) => Math.pow(Math.max(0, 1 - Math.pow(Math.min(Math.abs(x), 0.999), SQ_N)), 1 / SQ_N);

  /* ---------------------------------------------------------------- themes */

  const THEMES = [
    { bg: hex('#050810'), line: hex('#3ae7ff'), accent: hex('#a06bff'), block: hex('#080c17'), edge: hex('#c9f8ff') },
    { bg: hex('#0c0313'), line: hex('#ff3f9d'), accent: hex('#35e0ff'), block: hex('#14041a'), edge: hex('#ffc9e6') },
    { bg: hex('#02110d'), line: hex('#3dffb4'), accent: hex('#12f0d6'), block: hex('#04160f'), edge: hex('#c6ffe8') },
    { bg: hex('#0f0803'), line: hex('#ffb02e'), accent: hex('#ff5f3a'), block: hex('#160d04'), edge: hex('#ffe4b2') },
    { bg: hex('#0a0b13'), line: hex('#e2e8ff'), accent: hex('#94a8ff'), block: hex('#0f1119'), edge: hex('#ffffff') },
    { bg: hex('#e8edf8'), line: hex('#0b1020'), accent: hex('#2b3cff'), block: hex('#f5f8ff'), edge: hex('#05070f') },
  ];

  /* ----------------------------------------------------------------- state */

  const state = {
    screen: 'menu',
    mode: 'survival',
    travel: 0,
    dist: 0,
    speed: 11,
    boost: 0,
    slow: 1,
    p: 0,
    pTarget: 0,
    rot: 0,
    rotTarget: 0,
    lastSafe: Math.PI / 2,
    walls: [],
    wallCount: 0,
    lastGap: 0,
    nextSpawn: 0,
    shield: false,
    timeLeft: CFG.trialStart,
    runTime: 0,
    gates: 0,
    crashes: 0,
    themeIdx: 0,
    themePrev: 0,
    themeMix: 1,
    nextThemeAt: CFG.themeRun,
    shake: 0,
    flash: 0,
    flashCol: [255, 255, 255],
    particles: [],
    best: { survival: 0, trial: 0, classic: 0 },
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
  let LAT = 0.55;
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
    CX = W / 2;
    CY = H * 0.4;
    F = 0.9 * Math.hypot(W, H);
    LAT = clamp((0.32 * W) / (F / CFG.playerZ), 0.32, 0.74);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }

  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 120));

  /* --------------------------------------------------------------- camera */

  function curveX(z) {
    const t = clamp((z - 7) / 58, 0, 1);
    const k = t * t * (3 - 2 * t);
    return Math.sin(z * 0.026 + state.travel * 0.004) * 2.8 * k;
  }

  function curveY(z) {
    const t = clamp((z - 7) / 58, 0, 1);
    const k = t * t * (3 - 2 * t);
    return Math.cos(z * 0.021 + state.travel * 0.0031) * 1.5 * k;
  }

  const camX = () => 0;
  const PLAYER_A = Math.PI / 2;
  const TR = 1.6;
  const wrapPI = (a) => ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
  const MORPH_KEYS = [[0, 1], [450, 1], [670, 0], [970, 0], [1190, -1], [1640, -1], [1860, 0], [2160, 0], [2380, 1]];
  const MORPH_CYCLE = 2380;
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
  const playerR = () => clamp((H * 0.8 - CY) / (F / CFG.playerZ), 0.2, TR * 0.85);
  const angDiff = (a, b) => {
    let d = (a - b) % TAU;
    if (d > Math.PI) d -= TAU;
    if (d < -Math.PI) d += TAU;
    return Math.abs(d);
  };
  function surf(z, phi, h) {
    const zz = Math.max(z, CFG.zNear * 0.9);
    const kp = kappaAt(state.travel + zz);
    const sl = phi * TR;
    const ks = kp * sl;
    let x;
    let yd;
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
    const sc = F / zz;
    return [CX + shakeX + (curveX(zz) + x) * sc, CY + shakeY + (curveY(zz) + yd) * sc];
  }

  const projX = (x, z) => CX + shakeX + (x - camX()) * (F / z);
  const projY = (y, z) => CY + shakeY + y * (F / z);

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

  /* ------------------------------------------------------------------- ui */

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
    overTitle: document.getElementById('overTitle'),
    overEyebrow: document.getElementById('overEyebrow'),
    overDist: document.getElementById('overDist'),
    overBest: document.getElementById('overBest'),
    overNote: document.getElementById('overNote'),
    bestSurvival: document.getElementById('bestSurvival'),
    bestClassic: document.getElementById('bestClassic'),
    bestTrial: document.getElementById('bestTrial'),
    soundBtn: document.getElementById('soundBtn'),
    debug: document.getElementById('debug'),
    lastDist: -1,
    lastSpeed: -1,
    lastTimer: '',
  };

  const show = (el, on) => el.classList.toggle('is-hidden', !on);

  /* ---------------------------------------------------------- game logic */

  function colors() {
    const a = THEMES[state.themePrev];
    const b = THEMES[state.themeIdx];
    if (a === b) return { bg: a.bg, line: a.line, accent: a.accent, block: a.block, edge: a.edge };
    const t = smooth(clamp(state.themeMix, 0, 1));
    return {
      bg: mix(a.bg, b.bg, t),
      line: mix(a.line, b.line, t),
      accent: mix(a.accent, b.accent, t),
      block: mix(a.block, b.block, t),
      edge: mix(a.edge, b.edge, t),
    };
  }

  function difficulty() {
    return clamp((state.travel * (state.mode === 'survival' ? 1.5 : 1)) / 2400, 0, 1);
  }

  const PI = Math.PI;
  const OBSTACLES = {
    pillar: { w: 3, parts: [[PI, 0.6]] },
    twin: { w: 3, parts: [[1.25, 0.5], [-1.25, 0.5]] },
    bar: { w: 3, parts: [[PI / 2, 0.34], [-PI / 2, 0.34]] },
    tri: { w: 2, parts: [[2.1, 0.7], [-2.1, 0.7]] },
    claw: { w: 2, parts: [[0.95, 0.38], [-0.95, 0.38], [PI, 0.55]] },
  };

  function partAngle(w, p) {
    return w.safe + p.o + (w.spin ? w.spin * (state.runTime - w.t0) : 0);
  }

  function spawnSpiral(z, d) {
    const n = d > 0.45 && Math.random() < 0.5 ? 3 : 2;
    const rings = 6 + Math.floor(rand(0, 3));
    const dz = lerp(7.5, 6, d);
    const step = (Math.random() < 0.5 ? -1 : 1) * lerp(0.35, 0.5, d);
    const base = state.lastSafe - PI / n;
    let prev = null;
    for (let k = 0; k < rings; k++) {
      const parts = [];
      for (let j = 0; j < n; j++) parts.push({ o: base + (j * TAU) / n + k * step, hw: 0.36 });
      const w = {
        z: z + k * dz,
        safe: 0,
        gw: 0.4,
        gate: false,
        kind: 'cube',
        spin: 0,
        t0: state.runTime,
        done: false,
        parts,
        next: null,
      };
      if (prev) prev.next = w;
      prev = w;
      state.walls.push(w);
    }
    state.lastSafe += (rings - 1) * step;
    state.chainExtra = (rings - 1) * dz;
    state.walls.sort((a, b) => a.z - b.z);
    state.wallCount++;
  }

  function spawnWall(z) {
    const d = difficulty();
    const g = state.wallCount === 0 ? 1.0 : lerp(0.62, 0.36, d);
    let safe;
    if (state.wallCount === 0) safe = PLAYER_A;
    else safe = state.lastSafe + rand(-1.7, 1.7);
    state.lastSafe = safe;
    const gate = state.mode !== 'survival' && state.wallCount > 0 && state.wallCount % 4 === 3;
    let kind = 'pillar';
    let spin = 0;
    if (state.wallCount > 0) {
      const names = Object.keys(OBSTACLES);
      let tot = 0;
      names.forEach((n) => (tot += OBSTACLES[n].w));
      let r = Math.random() * tot;
      for (const n of names) {
        r -= OBSTACLES[n].w;
        if (r <= 0) {
          kind = n;
          break;
        }
      }
      if (!gate && d > 0.06 && Math.random() < 0.17) {
        spawnSpiral(z, d);
        return;
      }
      if (!gate && d > 0.15 && Math.random() < 0.22) {
        kind = 'spin';
        spin = (Math.random() < 0.5 ? -1 : 1) * lerp(0.9, 1.7, d);
      }
    }
    const parts = [];
    if (kind === 'spin') {
      parts.push({ o: 0, hw: 0.3 }, { o: PI, hw: 0.3 });
    } else {
      const k = lerp(1, 1.3, d);
      OBSTACLES[kind].parts.forEach(([o, hw]) => {
        const lim = Math.abs(o) - g - 0.05;
        parts.push({ o, hw: Math.max(0.15, Math.min(hw * k, lim)) });
      });
    }
    state.walls.push({
      z,
      safe,
      gw: g,
      gate,
      kind,
      spin,
      t0: state.runTime,
      done: false,
      parts,
    });
    state.wallCount++;
  }

  function intervalFor() {
    const t = clamp(state.travel / 2000, 0, 1);
    const sec = lerp(1.55, 0.92, t) * (state.mode === 'survival' ? 0.85 : 1);
    return Math.max(9, state.speed * sec);
  }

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
    state.speed = 11;
    state.boost = 0;
    state.slow = 1;
    state.p = 0;
    state.pTarget = 0;
    state.rot = 0;
    state.rotTarget = 0;
    state.lastSafe = PLAYER_A;
    state.walls.length = 0;
    state.chainExtra = 0;
    state.wallCount = 0;
    state.shield = false;
    state.timeLeft = CFG.trialStart;
    state.gates = 0;
    state.crashes = 0;
    state.themeIdx = 0;
    state.themePrev = 0;
    state.themeMix = 1;
    state.nextThemeAt = CFG.themeRun;
    state.shake = 0;
    state.flash = 0;
    state.particles.length = 0;
    state.newBest = false;

    spawnWall(FAR_Z - 8);
    spawnWall(FAR_Z - 24);
    spawnWall(FAR_Z - 40);
    state.nextSpawn = 16;

    show(ui.menu, false);
    show(ui.pause, false);
    show(ui.over, false);
    show(ui.hud, true);
    show(ui.timer, mode === 'trial');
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
    if (state.result > state.best[key]) {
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
    ui.overBest.textContent = state.best[key].toLocaleString('ru-RU');
    const diff = state.best[key] - state.result;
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
    try {
      localStorage.setItem('boostline-best', JSON.stringify(state.best));
    } catch (err) {
      /* noop */
    }
    ui.bestTrial.textContent = state.best.trial.toLocaleString('ru-RU');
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
        life: rand(0.35, 0.9),
        max: 0.9,
        col,
        size: rand(1.5, 4),
      });
    }
  }

  function collectGate(wall) {
    state.shield = true;
    state.boost = 1;
    state.gates++;
    if (state.mode === 'trial') state.timeLeft = Math.min(state.timeLeft + 3.4, 99);
    const x = CX + shakeX + curveX(CFG.playerZ) * (F / CFG.playerZ);
    const y = CY + shakeY + (curveY(CFG.playerZ) + playerR()) * (F / CFG.playerZ);
    burst(x, y, colors().accent, 16, 240);
    flash(0.22, colors().accent);
    Sound.gate();
  }

  function onHit(wall) {
    state.crashes++;
    shake(16);
    const x = CX + shakeX + curveX(CFG.playerZ) * (F / CFG.playerZ);
    const y = CY + shakeY + (curveY(CFG.playerZ) + playerR()) * (F / CFG.playerZ);
    burst(x, y, [255, 255, 255], 26, 340);
    Sound.crash();

    if (state.shield) {
      state.shield = false;
      state.slow = 0.62;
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
    state.flash = Math.max(0, state.flash - dt * 2.4);

    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        state.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.96;
      p.vy *= 0.96;
    }

    if (state.screen === 'menu') {
      state.travel += 9 * dt;
      state.dist = state.travel * 4;
      return;
    }
    if (state.screen !== 'playing') return;

    const t = clamp(state.runTime / 44, 0, 1);
    const base = state.mode === 'survival' ? lerp(13, 42, clamp(state.runTime / 36, 0, 1)) : lerp(11, 33, t);
    state.boost = Math.max(0, state.boost - dt / 2.6);
    state.slow = Math.min(1, state.slow + dt * 0.85);
    state.speed = base * (1 + 0.8 * state.boost) * state.slow;
    state.travel += state.speed * dt;
    state.dist = state.travel * 4;
    state.runTime += dt;

    if (state.travel > state.nextThemeAt) {
      state.themePrev = state.themeIdx;
      state.themeIdx = (state.themeIdx + 1 + Math.floor(Math.random() * (THEMES.length - 1))) % THEMES.length;
      state.themeMix = 0;
      state.nextThemeAt = state.travel + CFG.themeRun + rand(-40, 120);
    }
    state.themeMix = Math.min(1, state.themeMix + dt / 1.5);

    // steering
    let dir = 0;
    if (keys.left) dir -= 1;
    if (keys.right) dir += 1;
    let rate;
    if (tilt.ok) {
      const tv = tilt.val - tilt.zero;
      rate = clamp(Math.sign(tv) * Math.max(0, Math.abs(tv) - 0.06) * 7, -5.5, 5.5);
    } else {
      rate = dir * 3.0 + pointerRate.v;
    }
    state.rotTarget += rate * dt;
    state.rot += (state.rotTarget - state.rot) * Math.min(1, dt * 14);

    // walls
    for (let i = 0; i < state.walls.length; i++) {
      const w = state.walls[i];
      w.z -= state.speed * dt;
      if (w.done || w.z > CFG.hitZ) continue;
      w.done = true;
      const pLocal = PLAYER_A - state.rot;
      let hit = false;
      for (const p of w.parts) {
        if (angDiff(partAngle(w, p), pLocal) < p.hw + 0.09) hit = true;
      }
      if (hit) {
        onHit(w);
      } else if (w.gate && angDiff(w.safe, pLocal) < w.gw) {
        collectGate(w);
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

  /* ---------------------------------------------------------------- render */

  const SV = CFG.seg + 1;
  const NL = 8;
  const rX = new Float32Array(CFG.ringMax * SV);
  const rY = new Float32Array(CFG.ringMax * SV);
  const lX = new Float32Array(CFG.ringMax * NL);
  const lY = new Float32Array(CFG.ringMax * NL);
  const rBand = new Int8Array(CFG.ringMax);
  let rCount = 0;
  let themeLight = false;
  const LONG_LINES = true;

  function drawEndGlow(col) {
    const gz = FAR_Z * 0.9;
    const s = F / gz;
    const gx = CX + shakeX + curveX(gz) * s;
    const gy = CY + shakeY + curveY(gz) * s;
    const r = Math.max(110, 0.95 * s);
    const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r);
    g.addColorStop(0, rgba(col.line, 0.2));
    g.addColorStop(0.4, rgba(col.line, 0.07));
    g.addColorStop(1, rgba(col.line, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  function drawTunnel(col) {
    const near = CFG.zNear;
    const scroll = state.travel % CFG.ringSpacing;
    rCount = 0;

    for (let k = 0; k < CFG.ringMax; k++) {
      const z = near + k * CFG.ringSpacing - scroll;
      if (z < near * 0.92) continue;
      const hw = -TR * 0.03 * Math.sin(z * 0.11 - state.travel * 0.45);
      const base = rCount * SV;
      for (let i = 0; i <= CFG.seg; i++) {
        const q = surf(z, -Math.PI + (i / CFG.seg) * TAU, hw);
        rX[base + i] = q[0];
        rY[base + i] = q[1];
      }
      for (let m = 0; m < NL; m++) {
        const q = surf(z, wrapPI((m * TAU) / NL + state.rot), 0);
        lX[rCount * NL + m] = q[0];
        lY[rCount * NL + m] = q[1];
      }
      const a = clamp(1 - (z - near) / RANGE, 0, 1);
      rBand[rCount] = Math.min(NB - 1, Math.floor(a * NB));
      rCount++;
    }

    const lineRGB = col.line;
    for (let b = NB - 1; b >= 0; b--) {
      let any = false;
      for (let j = 0; j < rCount; j++) {
        if (rBand[j] === b) {
          any = true;
          break;
        }
      }
      if (!any) continue;

      const zMid = near + (1 - (b + 0.5) / NB) * RANGE;
      const lw = clamp(2.7 * Math.pow(near / zMid, 0.8), 0.45, 4.2);
      // fade the rings that sit right against the camera: their huge polygon
      // edges would otherwise read as a spider web across the whole screen
      const prox = clamp((zMid - near) / 2.1, 0, 1);
      const alpha = Math.pow((b + 0.5) / NB, 1.45) * 0.92 * prox;

      ctx.beginPath();
      for (let j = 0; j < rCount; j++) {
        if (rBand[j] !== b) continue;
        const base = j * SV;
        ctx.moveTo(rX[base], rY[base]);
        for (let i = 1; i <= CFG.seg; i++) ctx.lineTo(rX[base + i], rY[base + i]);
      }
      if (LONG_LINES && zMid > 13)
      for (let j = 0; j < rCount - 1; j++) {
        if (rBand[j] !== b || rBand[j + 1] !== b) continue;
        for (let m = 0; m < NL; m++) {
          ctx.moveTo(lX[j * NL + m], lY[j * NL + m]);
          ctx.lineTo(lX[(j + 1) * NL + m], lY[(j + 1) * NL + m]);
        }
      }
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = rgba(lineRGB, 1);
      // wide bloom strokes are the single most expensive thing here: only the
      // far half of the tunnel gets them, where the projected path is short
      if (prox > 0.6) {
        ctx.globalAlpha = alpha * 0.16;
        ctx.lineWidth = Math.min(lw * 4.2, 5);
        ctx.stroke();
      }
      ctx.globalAlpha = alpha;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function drawStreaks(col) {
    const list = streaks;
    const len = state.speed * 0.075;
    ctx.strokeStyle = rgba(col.line, 1);
    ctx.lineWidth = 1.2;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const z = p.z;
      if (z < CFG.zNear) continue;
      const a = clamp(1 - (z - CFG.zNear) / RANGE, 0, 1);
      const phi = wrapPI(p.a + state.rot - Math.PI / 2);
      const q1 = surf(z, phi, p.h);
      const q2 = surf(z + len, phi, p.h);
      ctx.globalAlpha = a * 0.4;
      ctx.beginPath();
      ctx.moveTo(q1[0], q1[1]);
      ctx.lineTo(q2[0], q2[1]);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  const HOTS = [[255, 70, 70], [255, 214, 10], [60, 255, 130], [255, 120, 20], [200, 80, 255], [0, 200, 255]];
  const FADE_DIST = 5000;
  const FADE_MAX = 0.9;
  let hotCur = HOTS[0].slice();

  function pickHot(col) {
    let best = HOTS[0];
    let bd = -1;
    for (const h of HOTS) {
      const d = Math.hypot(h[0] - col.line[0], h[1] - col.line[1], h[2] - col.line[2]) + 0.6 * Math.hypot(h[0] - col.bg[0], h[1] - col.bg[1], h[2] - col.bg[2]);
      if (d > bd) {
        bd = d;
        best = h;
      }
    }
    return best;
  }

  function drawWall(w, col) {
    const z = w.z;
    if (z < CFG.zNear * 0.9 || z > FAR_Z + 8) return;
    const s = F / z;
    const ox = curveX(z);
    const oy = curveY(z);
    const P = (r, phi) => surf(z, phi, TR - r);
    const PZ = (zz, r, phi) => surf(zz, phi, TR - r);
    const fade = clamp((FAR_Z + 8 - z) / 12, 0, 1);
    ctx.globalAlpha = fade;

    const blend = clamp(state.dist / FADE_DIST, 0, 1) * FADE_MAX;
    const hot = hotCur;
    const strokeC = mix(hot, col.line, blend);
    const white = [255, 255, 255];
    const bgLum = 0.2126 * col.bg[0] + 0.7152 * col.bg[1] + 0.0722 * col.bg[2];
    const isLight = bgLum > 110;
    const faceA = isLight ? mix(col.bg, white, 0.7) : mix(col.bg, col.line, 0.16);
    const faceB = isLight ? mix(col.bg, white, 0.5) : mix(col.bg, col.line, 0.07);
    const fillOut = mix(mix(col.bg, hot, isLight ? 0.18 : 0.28), faceB, blend);
    const fillIn = mix(mix(col.bg, hot, isLight ? 0.4 : 0.5), faceA, blend);
    const sAlpha = lerp(0.95, 0.65, blend);
    const lwB = Math.max(1.4, Math.min(3.4, s * 0.03));

    // faint rim ring, so the depth of the barrier reads
    ctx.beginPath();
    for (let i = 0; i <= CFG.seg; i++) {
      const a = -PI + (i / CFG.seg) * TAU;
      const q = P(TR, a);
      if (i === 0) ctx.moveTo(q[0], q[1]);
      else ctx.lineTo(q[0], q[1]);
    }
    ctx.strokeStyle = rgba(col.accent, 0.18);
    ctx.lineWidth = Math.max(1, Math.min(3, s * 0.008));
    ctx.stroke();

    if (w.kind === 'cube') {
      const rc = playerR();
      const rs = 0.15;
      const ha = 0.33;
      const depth = 1.1;
      w.parts.forEach((p, j) => {
        const a = wrapPI(partAngle(w, p) + state.rot - PI / 2);
        if (w.next && w.next.z < FAR_Z + 8) {
          const p2 = w.next.parts[j];
          const a2 = a + wrapPI(partAngle(w.next, p2) - partAngle(w, p));
          ctx.beginPath();
          const M = 8;
          for (let m = 0; m <= M; m++) {
            const t = m / M;
            const q = PZ(lerp(z + depth * 0.5, w.next.z, t), rc, lerp(a, a2, t));
            if (m === 0) ctx.moveTo(q[0], q[1]);
            else ctx.lineTo(q[0], q[1]);
          }
          ctx.lineCap = 'round';
          ctx.strokeStyle = rgba(strokeC, 0.18 * sAlpha);
          ctx.lineWidth = lwB * 3.2;
          ctx.stroke();
          ctx.strokeStyle = rgba(strokeC, 0.7 * sAlpha);
          ctx.lineWidth = Math.max(1, lwB * 0.8);
          ctx.stroke();
        }
        const rr = [rc - rs, rc + rs];
        const aa = [a - ha, a + ha];
        const front = [[rr[0], aa[0]], [rr[1], aa[0]], [rr[1], aa[1]], [rr[0], aa[1]]].map(([r, an]) => PZ(z, r, an));
        const back = [[rr[0], aa[0]], [rr[1], aa[0]], [rr[1], aa[1]], [rr[0], aa[1]]].map(([r, an]) => PZ(z + depth, r, an));
        ctx.lineJoin = 'round';
        for (let e = 0; e < 4; e++) {
          const e2 = (e + 1) % 4;
          ctx.beginPath();
          ctx.moveTo(front[e][0], front[e][1]);
          ctx.lineTo(front[e2][0], front[e2][1]);
          ctx.lineTo(back[e2][0], back[e2][1]);
          ctx.lineTo(back[e][0], back[e][1]);
          ctx.closePath();
          ctx.fillStyle = rgba(fillIn, 0.85);
          ctx.fill();
          ctx.strokeStyle = rgba(strokeC, 0.55 * sAlpha);
          ctx.lineWidth = Math.max(1, lwB * 0.6);
          ctx.stroke();
        }
        ctx.beginPath();
        front.forEach((q, e) => (e ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
        ctx.closePath();
        ctx.fillStyle = rgba(mix(fillOut, strokeC, 0.18), 1);
        ctx.fill();
        ctx.strokeStyle = rgba(strokeC, 0.22);
        ctx.lineWidth = lwB * 3;
        ctx.stroke();
        ctx.strokeStyle = rgba(strokeC, sAlpha);
        ctx.lineWidth = lwB;
        ctx.stroke();
      });
      ctx.globalAlpha = 1;
      return;
    }

    const N = 10;
    for (const p of w.parts) {
      const a0 = wrapPI(partAngle(w, p) + state.rot - PI / 2);
      const hw = p.hw;
      const rIn = 0.12;
      ctx.beginPath();
      let q = P(TR * 1.04, a0 - hw);
      ctx.moveTo(q[0], q[1]);
      for (let i = 1; i <= N; i++) {
        q = P(TR * 1.04, a0 - hw + (2 * hw * i) / N);
        ctx.lineTo(q[0], q[1]);
      }
      q = P(rIn, a0 + hw * 0.3);
      ctx.lineTo(q[0], q[1]);
      q = P(rIn, a0 - hw * 0.3);
      ctx.lineTo(q[0], q[1]);
      ctx.closePath();
      const g = ctx.createLinearGradient(...P(TR, a0), ...P(rIn, a0));
      g.addColorStop(0, rgba(fillOut, 1));
      g.addColorStop(1, rgba(fillIn, 1));
      ctx.fillStyle = g;
      ctx.fill();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = rgba(strokeC, 0.2 * sAlpha);
      ctx.lineWidth = Math.max(4, Math.min(12, s * 0.1));
      ctx.stroke();
      ctx.strokeStyle = rgba(w.spin ? mix(mix(hot, white, 0.5), col.edge, blend) : strokeC, sAlpha);
      ctx.lineWidth = lwB;
      ctx.stroke();
      const tip = P(rIn, a0);
      ctx.beginPath();
      ctx.arc(tip[0], tip[1], Math.max(1.5, s * 0.025), 0, TAU);
      ctx.fillStyle = rgba(mix(white, col.edge, blend), 0.95);
      ctx.fill();
    }

    if (w.gate) {
      // boost pad lying flat on the tunnel floor
      const rp = TR * 0.985;
      const ph = Math.min(0.42, w.gw * 0.8);
      const a = wrapPI(w.safe + state.rot - PI / 2);
      const z1 = z - 1.6;
      const z2 = z + 1.6;
      const c = [PZ(z1, rp, a - ph), PZ(z1, rp, a + ph), PZ(z2, rp, a + ph), PZ(z2, rp, a - ph)];
      ctx.beginPath();
      c.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
      ctx.closePath();
      ctx.fillStyle = rgba(col.accent, 0.28);
      ctx.fill();
      ctx.strokeStyle = rgba(col.accent, 0.25);
      ctx.lineWidth = Math.max(4, s * 0.05);
      ctx.stroke();
      ctx.strokeStyle = rgba(col.accent, 0.95);
      ctx.lineWidth = Math.max(1.2, s * 0.014);
      ctx.stroke();
      const off = (state.travel * 0.5) % 1.0;
      ctx.lineCap = 'round';
      for (let t = 0; t < 4; t++) {
        const zc = z1 + 0.3 + t * 1.0 + off;
        if (zc > z2) continue;
        const l = PZ(zc - 0.35, rp, a - ph * 0.85);
        const m = PZ(zc, rp, a);
        const r2 = PZ(zc - 0.35, rp, a + ph * 0.85);
        ctx.beginPath();
        ctx.moveTo(l[0], l[1]);
        ctx.lineTo(m[0], m[1]);
        ctx.lineTo(r2[0], r2[1]);
        ctx.strokeStyle = rgba(col.edge, 0.9);
        ctx.lineWidth = Math.max(1.2, s * 0.016);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawWalls(col) {
    const target = pickHot(THEMES[state.themeIdx]);
    hotCur = mix(hotCur, target, 0.06);
    for (let i = state.walls.length - 1; i >= 0; i--) drawWall(state.walls[i], col);
  }

  function drawPlayer(col) {
    const s = F / CFG.playerZ;
    const x = CX + shakeX + curveX(CFG.playerZ) * s;
    const y = CY + shakeY + (curveY(CFG.playerZ) + playerR()) * s;
    const glow = state.boost > 0.05;

    ctx.save();
    ctx.translate(x, y);

    if (glow) {
      ctx.beginPath();
      ctx.arc(0, 0, 30 + Math.sin(state.travel * 2) * 3, 0, TAU);
      ctx.fillStyle = rgba(col.accent, 0.08);
      ctx.fill();
    }

    ctx.beginPath();
    ctx.moveTo(0, -12);
    ctx.lineTo(8.5, 0);
    ctx.lineTo(0, 12);
    ctx.lineTo(-8.5, 0);
    ctx.closePath();
    ctx.fillStyle = rgba(col.accent, 0.16);
    ctx.fill();
    ctx.strokeStyle = rgba(col.edge, 0.95);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.strokeStyle = rgba(col.accent, 0.22);
    ctx.lineWidth = 7;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 2.3, 0, TAU);
    ctx.fillStyle = rgba(col.edge, 1);
    ctx.fill();

    if (state.shield) {
      const r = 20 + Math.sin(state.travel * 5) * 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.strokeStyle = rgba(col.accent, 0.85);
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 7]);
      ctx.lineDashOffset = -state.travel * 6;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = rgba(col.accent, 0.14);
      ctx.lineWidth = 5;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawParticles() {
    for (let i = 0; i < state.particles.length; i++) {
      const p = state.particles[i];
      const a = clamp(p.life / p.max, 0, 1);
      ctx.globalAlpha = a;
      ctx.fillStyle = rgba(p.col, 1);
      const sz = p.size * a;
      ctx.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
    }
    ctx.globalAlpha = 1;
  }

  function render() {
    const col = colors();

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = rgba(col.bg, 1);
    ctx.fillRect(0, 0, W, H);

    shakeX = state.shake ? rand(-1, 1) * state.shake : 0;
    shakeY = state.shake ? rand(-1, 1) * state.shake : 0;

    drawEndGlow(col);
    drawTunnel(col);
    drawStreaks(col);
    drawWalls(col);
    if (state.screen !== 'menu') drawPlayer(col);
    drawParticles();


    if (state.flash > 0.002) {
      ctx.globalAlpha = clamp(state.flash, 0, 1) * 0.5;
      ctx.fillStyle = rgba(state.flashCol, 1);
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }

    const lum = 0.2126 * col.bg[0] + 0.7152 * col.bg[1] + 0.0722 * col.bg[2];
    const isLight = lum > 120;
    if (isLight !== themeLight) {
      themeLight = isLight;
      document.body.classList.toggle('theme-light', isLight);
    }
  }

  /* ------------------------------------------------------------- particles */

  const streaks = [];
  for (let i = 0; i < 80; i++) {
    const a = rand(0, TAU);
    const r = Math.sqrt(Math.random()) * 0.82;
    streaks.push({ a, h: TR - r * TR, z: rand(CFG.zNear, FAR_Z) });
  }

  function updateStreaks(dt) {
    const sp = state.screen === 'playing' ? state.speed : 9;
    for (let i = 0; i < streaks.length; i++) {
      const p = streaks[i];
      p.z -= sp * dt * 1.35;
      if (p.z < CFG.zNear) {
        const a = rand(0, TAU);
        const r = Math.sqrt(Math.random()) * 0.82;
        p.a = a;
        p.h = TR - r * TR;
        p.z = FAR_Z * rand(0.7, 1);
      }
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
    v = clamp(v, -80, 80) * (Math.PI / 180);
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
          break;
        case 'KeyM':
          toggleSound();
          break;
        case 'Enter':
        case 'Space':
          if (state.screen === 'menu') startGame('survival');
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
    ui.soundBtn.setAttribute('aria-label', on ? '\u0417\u0432\u0443\u043a \u0432\u043a\u043b\u044e\u0447\u0451\u043d' : '\u0417\u0432\u0443\u043a \u0432\u044b\u043a\u043b\u044e\u0447\u0435\u043d');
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
        updateStreaks(1 / 60);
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
      updateStreaks(1 / 60);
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
      lateral: Number(state.p.toFixed(3)),
      lateral_max: Number(LAT.toFixed(3)),
      shield: state.shield,
      boost: Number(state.boost.toFixed(2)),
      time_left: state.mode === 'trial' ? Number(state.timeLeft.toFixed(2)) : null,
      best: state.best,
      rotation: Number(state.rot.toFixed(3)),
      walls: state.walls
        .filter((w) => w.z > CFG.zNear && !w.done)
        .map((w) => ({
          z: Number(w.z.toFixed(2)),
          type: w.kind,
          safe_angle: Number(w.safe.toFixed(3)),
          gate: w.gate,
        })),
      note: 'player is fixed at the bottom; the tunnel rotates (rotation, rad); distance in metres',
    });
  };

  window.__boostline = { tilt, state, CFG, startGame, toMenu };
})();

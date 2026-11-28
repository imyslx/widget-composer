/* Ambient Window: the "Ambient Glow" art style (docs/ambient-window-glow-edition.md).
 *
 * Instead of drawing the forest and the fire, the scene is shown as light over a glass card:
 *   - the fire, in layers: a wide orange glow, an amber one, the yellow to amber light of the
 *     flames, a small white to pale yellow core, and a long flat light on the ground. Short bands
 *     of light rise from the core like flames. The fire breathes slowly and flares for a moment
 *     when the fire's sound pops,
 *   - cool light in the air: large, soft teal and cyan glows at the sides and the top, which set
 *     the warm fire off,
 *   - ribbons: slow, translucent bands of light like silk, flowing out from the fire, waving and
 *     twisting. Their colour changes along them, from the fire's pale yellow to amber, and on
 *     some to teal,
 *   - particles: small sparks rising from the fire, a few larger ones, more of them when the
 *     fire's sound pops, and a few large, faint lights further away.
 * Everything adds up as light ("lighter"). The glows and bands are drawn into a canvas at half the
 * resolution and then stretched onto the page's canvas: they are soft anyway, it is lighter work,
 * and the stretching smooths the slices a band is drawn with. The sparks are drawn sharp on top.
 * The cool light moves so slowly that it is drawn at a quarter of the resolution and only five
 * times a second, then stretched like the rest. The glass and the smoke behind it are CSS
 * (styles/main.css).
 *
 * Every frame only places sprites (small canvases drawn once per size or palette) with a
 * transform and globalAlpha. No shape is filled per frame: filling paths every frame brought iCUE
 * down (see scene.js).
 */
(function (root) {
  "use strict";

  const TAU = Math.PI * 2;

  // Colours of each palette, as "r, g, b":
  //   white, hot: the core of the fire (white, pale yellow); gold, amber: the flames and their
  //   light; deep: the wide outer glow; pale: soft light; air0, air1: the cool light in the air,
  //   which sets the fire off; spark: the sparks.
  const PALETTES = {
    amber: {
      white: "255, 252, 240", hot: "255, 238, 178", gold: "255, 194, 78", amber: "255, 138, 36", deep: "228, 86, 26", pale: "255, 178, 108",
      air0: "34, 198, 188", air1: "48, 178, 226", spark: ["255, 222, 150", "255, 166, 76"]
    },
    blue: {
      white: "242, 250, 255", hot: "204, 236, 255", gold: "124, 202, 255", amber: "62, 142, 250", deep: "42, 72, 210", pale: "150, 210, 245",
      air0: "128, 92, 226", air1: "92, 84, 214", spark: ["200, 236, 255", "120, 186, 255"]
    },
    champagne: {
      white: "255, 252, 242", hot: "255, 244, 212", gold: "248, 222, 162", amber: "232, 186, 116", deep: "192, 128, 72", pale: "250, 230, 198",
      air0: "70, 172, 180", air1: "88, 150, 204", spark: ["255, 242, 210", "238, 204, 146"]
    },
    teal: {
      white: "236, 255, 252", hot: "190, 255, 238", gold: "90, 226, 204", amber: "28, 170, 170", deep: "24, 82, 150", pale: "140, 220, 230",
      air0: "72, 92, 204", air1: "44, 62, 164", spark: ["180, 252, 236", "96, 212, 210"]
    },
    indigo: {
      white: "246, 240, 255", hot: "226, 210, 255", gold: "178, 146, 255", amber: "124, 90, 238", deep: "82, 48, 182", pale: "204, 176, 250",
      air0: "40, 172, 202", air1: "60, 122, 222", spark: ["222, 202, 255", "160, 130, 250"]
    }
  };
  // The palette "Match Scene" picks for each scene.
  const SCENE_PALETTE = { "forest-camp": "amber" };

  // Where the fire stands, relative to the slot: in the middle, a little below the centre.
  const FIRE_X = 0.5;
  const GROUND = 0.86;

  // The cool light in the air: place (relative to the slot), radii (slot heights), colour,
  // strength and pace (changes per second, kept slow). Kept to the sides and the top.
  const AIR = [
    { x: 0.03, y: 0.62, rx: 0.75, ry: 0.6, color: "air0", alpha: 0.28, rate: 0.03 },
    { x: 0.97, y: 0.3, rx: 0.85, ry: 0.65, color: "air1", alpha: 0.3, rate: 0.025 },
    { x: 0.6, y: -0.08, rx: 1.1, ry: 0.32, color: "air0", alpha: 0.16, rate: 0.02 },
    { x: 0.86, y: 0.92, rx: 0.5, ry: 0.28, color: "air0", alpha: 0.14, rate: 0.035 }
  ];

  // The fire's light, from the widest layer to the core: offset from the fire's base and radii
  // (slot heights), colour, strength, how much a pop brightens it, and pace.
  const FIRE = [
    { dx: 0, dy: -0.1, rx: 0.9, ry: 0.48, color: "deep", alpha: 0.42, pop: 0.2, rate: 0.03 },     // wide orange glow
    { dx: 0, dy: -0.12, rx: 0.48, ry: 0.32, color: "amber", alpha: 0.5, pop: 0.35, rate: 0.05 },  // amber
    { dx: 0, dy: -0.15, rx: 0.17, ry: 0.25, color: "gold", alpha: 0.5, pop: 0.6, rate: 0.08 },    // the flames' light
    { dx: 0, dy: 0.015, rx: 0.7, ry: 0.04, color: "gold", alpha: 0.55, pop: 0.4, rate: 0.04 },    // on the ground
    { dx: 0, dy: 0.04, rx: 1.15, ry: 0.08, color: "amber", alpha: 0.3, pop: 0.25, rate: 0.03 },   // ... and wider
    { dx: 0, dy: -0.045, rx: 0.09, ry: 0.07, color: "hot", alpha: 0.75, pop: 0.8, rate: 0.12 },   // core: pale yellow
    { dx: 0, dy: -0.04, rx: 0.036, ry: 0.03, color: "white", alpha: 0.95, pop: 0.9, rate: 0.15 }  // core: white
  ];

  // The flames: short bands of light rising from the core, swaying and twisting faster than the
  // ribbons. Offset from the fire, height and width (slot heights), the look (the inner ones are
  // filled with light, the outer ones are silk), strength and pace.
  const TONGUES = [
    { dx: 0, height: 0.4, width: 0.1, look: "flame", alpha: 0.42, pace: 1.0 },
    { dx: -0.045, height: 0.3, width: 0.08, look: "flame", alpha: 0.36, pace: 1.2 },
    { dx: 0.05, height: 0.33, width: 0.08, look: "flame", alpha: 0.36, pace: 1.1 },
    { dx: -0.095, height: 0.19, width: 0.06, look: "silk", alpha: 0.36, pace: 1.35 },
    { dx: 0.1, height: 0.21, width: 0.06, look: "silk", alpha: 0.36, pace: 1.3 },
    { dx: 0.015, height: 0.52, width: 0.045, look: "silk", alpha: 0.28, pace: 0.9 }
  ];
  const TONGUE_RAMP = ["hot", "gold", "amber"]; // their colour from the base to the tip

  // The ribbons. Each starts near the fire (start, in slot widths from it) and flows out to one
  // side (dir), rising as it goes: length (slot widths), rise, thickness and wave height (slot
  // heights), the silk or haze look, its colours from the fire outwards, strength, how often it
  // twists along its length, and its own pace.
  const RIBBONS = [
    { dir: 1, start: -0.03, length: 0.64, rise: 0.6, thick: 0.22, look: "silk", ramp: ["hot", "gold", "amber", "amber"], alpha: 0.46, wave: 0.1, twist: 0.9, pace: 1.0 },
    { dir: -1, start: -0.02, length: 0.6, rise: 0.48, thick: 0.18, look: "silk", ramp: ["hot", "gold", "amber", "amber"], alpha: 0.4, wave: 0.085, twist: 1.1, pace: 0.85 },
    { dir: 1, start: 0.0, length: 0.46, rise: 0.72, thick: 0.12, look: "silk", ramp: ["gold", "amber", "air0"], alpha: 0.36, wave: 0.08, twist: 1.2, pace: 0.9 },
    { dir: 1, start: 0.02, length: 0.52, rise: 0.25, thick: 0.1, look: "silk", ramp: ["gold", "pale", "amber"], alpha: 0.38, wave: 0.06, twist: 1.4, pace: 1.2 },
    { dir: -1, start: 0.01, length: 0.5, rise: 0.2, thick: 0.09, look: "silk", ramp: ["gold", "amber", "air1"], alpha: 0.34, wave: 0.055, twist: 1.6, pace: 1.1 },
    { dir: 1, start: -0.45, length: 0.95, rise: 0.06, thick: 0.28, look: "haze", ramp: ["deep", "amber", "deep"], alpha: 0.22, wave: 0.05, twist: 0.5, pace: 0.6 }
  ];

  // A slice of a band, across it. Silk: a thin bright line at each edge over a clear sheet, like
  // light catching the edges of a translucent cloth. Flame: the same edges, filled with light.
  // Haze: soft all through.
  const LOOKS = {
    flame: [[0, 0], [0.06, 0.35], [0.12, 0.85], [0.2, 0.6], [0.5, 0.55], [0.8, 0.6], [0.88, 0.85], [0.94, 0.35], [1, 0]],
    silk: [[0, 0], [0.05, 0.35], [0.1, 0.9], [0.16, 0.5], [0.28, 0.22], [0.5, 0.15], [0.72, 0.22], [0.84, 0.5], [0.9, 0.75], [0.95, 0.3], [1, 0]],
    haze: [[0, 0], [0.2, 0.25], [0.5, 0.6], [0.8, 0.25], [1, 0]]
  };
  const RAMP_STEPS = 10;     // colours along a band

  const SOFT = 0.5;          // the resolution of the glows and bands, relative to the page
  const AIR_RES = 0.25;      // ... and of the cool light,
  const AIR_EVERY = 0.2;     // which is drawn again every this many seconds
  const RIBBON_STEP = 12;    // CSS px between the joints of a ribbon
  const TONGUE_STEP = 8;     // ... and of a flame
  const MAX_SPARKS = 120;
  const MAX_EMBERS = 10;     // the larger sparks
  const MAX_BOKEH = 14;

  // A slow value in -1..1 that never quite repeats: three sines at unrelated speeds.
  class Slow {
    constructor(rate) {
      this.parts = [1, 1.618, 2.414].map((k) => ({ f: rate * k * (0.8 + 0.4 * Math.random()), p: Math.random() * TAU }));
    }
    at(t) {
      let v = 0;
      for (const q of this.parts) v += Math.sin(TAU * q.f * t + q.p);
      return v / 3;
    }
  }

  function smooth(a, b, x) {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }

  function rand(a, b) {
    return a + Math.random() * (b - a);
  }

  function rgb(text) {
    return text.split(",").map(Number);
  }

  function withMotion(list, extra) {
    return list.map((g) => Object.assign({
      mx: new Slow(g.rate || 0.05), my: new Slow(g.rate || 0.05), ms: new Slow((g.rate || 0.05) * 1.3),
      mr: new Slow((g.rate || 0.05) * 0.8), ma: new Slow((g.rate || 0.05) * 1.6),
      p1: Math.random() * TAU, p2: Math.random() * TAU, p3: Math.random() * TAU,
      xs: [], ys: [], ts: [], as: []
    }, extra ? extra() : {}, g));
  }

  class GlowScene {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.soft = document.createElement("canvas");
      this.softCtx = this.soft.getContext("2d");
      this.airLayer = document.createElement("canvas");
      this.airCtx = this.airLayer.getContext("2d");
      this.airWait = 0;
      this.time = 0;    // the light's own clock (runs faster or slower with "Light Speed")
      this.clock = 0;   // real time, for the fire's breathing
      this.flash = 0;   // how much a pop is brightening the fire now (0..1)
      this.breath = [new Slow(0.45), new Slow(1.1)];
      this.sparks = [];
      this.embers = [];
      this.bokeh = [];
      this.sparkDebt = 0;
      this.emberDebt = 0;
      this.bokehDebt = 0;
      this.opts = { palette: "scene", intensity: 1, speed: 1, spread: 1, density: 1, link: 1 };
      this.sceneId = "forest-camp";
      this.paletteName = "";
      this.air = withMotion(AIR);
      this.fire = withMotion(FIRE);
      this.tongues = withMotion(TONGUES, () => ({ dl: new Slow(0.3) }));
      this.ribbons = withMotion(RIBBONS, () => ({ d1: new Slow(0.03), d2: new Slow(0.05), d3: new Slow(0.04), da: new Slow(0.06), dy: new Slow(0.025) }));
      this.resize();
    }

    // Settings: palette ("scene" or a palette name) and the multipliers from the iCUE settings.
    configure(opts) {
      Object.assign(this.opts, opts);
      this.airWait = 0;
      const name = this.opts.palette === "scene" || !PALETTES[this.opts.palette] ? SCENE_PALETTE[this.sceneId] || "amber" : this.opts.palette;
      if (name !== this.paletteName) {
        this.paletteName = name;
        this.buildSprites();
      }
    }

    resize() {
      const dpr = Math.min(2, Math.max(1, root.devicePixelRatio || 1));
      const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight);
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.soft.width = Math.max(1, Math.round(w * dpr * SOFT));
      this.soft.height = Math.max(1, Math.round(h * dpr * SOFT));
      this.airLayer.width = Math.max(1, Math.round(w * dpr * AIR_RES));
      this.airLayer.height = Math.max(1, Math.round(h * dpr * AIR_RES));
      this.airWait = 0;
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      this.s = Math.min(w, h) / 350; // one design px
      this.fx = w * FIRE_X;
      this.fy = h * GROUND;
      if (!this.paletteName) this.configure({});
      else this.buildSprites();
    }

    // ---- sprites, drawn once per size and palette ----

    sprite(width, height, draw) {
      const c = document.createElement("canvas");
      c.width = Math.max(2, Math.round(width));
      c.height = Math.max(2, Math.round(height));
      draw(c.getContext("2d"), c.width, c.height);
      return c;
    }

    // A slice of a band in one colour. Along the band it fades from its middle to both ends (a
    // tent), so two slices that overlap by half always add up to full strength.
    slice(look, color) {
      return this.sprite(32, 128, (x, w, h) => {
        const g = x.createLinearGradient(0, 0, 0, h);
        for (const [at, a] of LOOKS[look]) g.addColorStop(at, `rgba(${color}, ${a})`);
        x.fillStyle = g;
        x.fillRect(0, 0, w, h);
        const tent = x.createLinearGradient(0, 0, w, 0);
        tent.addColorStop(0, "rgba(0, 0, 0, 0)");
        tent.addColorStop(0.5, "rgba(0, 0, 0, 1)");
        tent.addColorStop(1, "rgba(0, 0, 0, 0)");
        x.globalCompositeOperation = "destination-in";
        x.fillStyle = tent;
        x.fillRect(0, 0, w, h);
      });
    }

    // RAMP_STEPS slices whose colour goes through the palette colours named in `names`.
    ramp(look, names) {
      const pal = this.pal, stops = names.map((n) => rgb(pal[n]));
      const out = [];
      for (let i = 0; i < RAMP_STEPS; i++) {
        const at = (i / (RAMP_STEPS - 1)) * (stops.length - 1);
        const k = Math.min(stops.length - 2, Math.floor(at)), f = at - k;
        const c = stops[k].map((v, j) => Math.round(v + (stops[k + 1][j] - v) * f));
        out.push(this.slice(look, c.join(", ")));
      }
      return out;
    }

    buildSprites() {
      const pal = PALETTES[this.paletteName];
      this.pal = pal;
      // a soft round light, nearly a Gaussian
      this.blob = {};
      for (const key of ["white", "hot", "gold", "amber", "deep", "pale", "air0", "air1"]) {
        this.blob[key] = this.sprite(256, 256, (x, n) => {
          const c = n / 2, g = x.createRadialGradient(c, c, 0, c, c, c);
          const stops = [[0, 1], [0.2, 0.78], [0.4, 0.44], [0.6, 0.18], [0.8, 0.05], [1, 0]];
          for (const [at, a] of stops) g.addColorStop(at, `rgba(${pal[key]}, ${a})`);
          x.fillStyle = g;
          x.fillRect(0, 0, n, n);
        });
      }
      // the bands' colours along them
      this.ramps = {};
      for (const band of [...RIBBONS, ...TONGUES.map((f) => ({ look: f.look, ramp: TONGUE_RAMP }))]) {
        const key = band.look + ":" + band.ramp.join(",");
        if (!this.ramps[key]) this.ramps[key] = this.ramp(band.look, band.ramp);
      }
      // a spark: a bright point with a faint halo; a bokeh light: a large, very soft light
      this.sparkSprites = pal.spark.map((c) => this.sprite(32, 32, (x, n) => {
        const m = n / 2, g = x.createRadialGradient(m, m, 0, m, m, m);
        g.addColorStop(0, `rgba(${c}, 1)`);
        g.addColorStop(0.14, `rgba(${c}, 0.9)`);
        g.addColorStop(0.3, `rgba(${c}, 0.22)`);
        g.addColorStop(0.6, `rgba(${c}, 0.05)`);
        g.addColorStop(1, `rgba(${c}, 0)`);
        x.fillStyle = g;
        x.fillRect(0, 0, n, n);
      }));
      this.bokehSprites = pal.spark.map((c) => this.sprite(64, 64, (x, n) => {
        const m = n / 2, g = x.createRadialGradient(m, m, 0, m, m, m);
        g.addColorStop(0, `rgba(${c}, 0.7)`);
        g.addColorStop(0.35, `rgba(${c}, 0.5)`);
        g.addColorStop(0.7, `rgba(${c}, 0.12)`);
        g.addColorStop(1, `rgba(${c}, 0)`);
        x.fillStyle = g;
        x.fillRect(0, 0, n, n);
      }));
      // sparks already in the air keep their old colour until they fade
    }

    // ---- the sound ----

    // A crackle, pop or split of the fire as it is heard (strength 0..1). Only pops show: the
    // fire flares for a moment and a few more sparks fly.
    spark(kind, strength) {
      const link = this.opts.link;
      if (kind !== "pop" || link <= 0) return;
      this.flash = Math.min(1, this.flash + (0.5 + 0.5 * strength) * Math.min(1, link));
      const n = Math.round((2 + 2 * strength) * link);
      for (let i = 0; i < n; i++) this.addSpark(1.4, 0.75 + 0.25 * strength);
      if (Math.random() < 0.4 * link) this.addEmber(1.3);
    }

    addSpark(lift, bright) {
      if (this.sparks.length >= MAX_SPARKS) return;
      const s = this.s, h = this.h;
      const big = Math.pow(Math.random(), 2.5);
      this.sparks.push({
        x: this.fx + (Math.random() + Math.random() - 1) * 0.12 * h,
        y: this.fy - rand(0.02, 0.2) * h,
        vx: (Math.random() - 0.5) * 22 * s * lift,
        vy: -rand(20, 55) * s * lift,
        sway: rand(3, 12) * s,
        freq: rand(0.2, 0.8),
        phase: Math.random() * TAU,
        age: 0,
        life: rand(2.5, 6) / Math.sqrt(lift),
        r: (0.5 + 1.4 * big) * s,
        bright: bright * rand(0.55, 1),
        sprite: Math.random() < 0.55 ? 0 : 1
      });
    }

    // A larger spark: slower, longer, and bright.
    addEmber(lift) {
      if (this.embers.length >= MAX_EMBERS) return;
      const s = this.s, h = this.h;
      this.embers.push({
        x: this.fx + (Math.random() + Math.random() - 1) * 0.1 * h,
        y: this.fy - rand(0.05, 0.22) * h,
        vx: (Math.random() - 0.5) * 14 * s * lift,
        vy: -rand(12, 30) * s * lift,
        sway: rand(6, 16) * s,
        freq: rand(0.15, 0.45),
        phase: Math.random() * TAU,
        age: 0,
        life: rand(4, 8),
        r: rand(2.4, 4) * s,
        bright: rand(0.75, 1),
        sprite: Math.random() < 0.6 ? 0 : 1
      });
    }

    addBokeh() {
      if (this.bokeh.length >= MAX_BOKEH) return;
      const s = this.s, h = this.h;
      this.bokeh.push({
        x: this.fx + (Math.random() - 0.5) * 1.2 * h,
        y: h * rand(0.35, 0.85),
        vx: (Math.random() - 0.5) * 6 * s,
        vy: -rand(6, 16) * s,
        age: 0,
        life: rand(5, 10),
        r: rand(3, 9) * s,
        bright: rand(0.3, 0.7),
        sprite: Math.random() < 0.5 ? 0 : 1
      });
    }

    // ---- each frame ----

    frame(dt) {
      const ctx = this.ctx, soft = this.softCtx, o = this.opts, k = this.dpr * SOFT;
      this.time += dt * o.speed;
      this.clock += dt;
      this.flash *= Math.exp(-dt / 0.2);
      // the glows and bands, at half resolution
      soft.setTransform(1, 0, 0, 1, 0, 0);
      soft.globalAlpha = 1;
      soft.globalCompositeOperation = "source-over";
      soft.clearRect(0, 0, this.soft.width, this.soft.height);
      // the cool light, drawn again now and then
      this.airWait -= dt;
      if (this.airWait <= 0) {
        this.airWait = AIR_EVERY;
        const air = this.airCtx;
        air.setTransform(1, 0, 0, 1, 0, 0);
        air.globalAlpha = 1;
        air.globalCompositeOperation = "source-over";
        air.clearRect(0, 0, this.airLayer.width, this.airLayer.height);
        air.globalCompositeOperation = "lighter";
        this.drawAir(air, this.dpr * AIR_RES);
      }
      soft.drawImage(this.airLayer, 0, 0, this.soft.width, this.soft.height);
      soft.globalCompositeOperation = "lighter";
      this.drawFire(soft, k);
      this.drawRibbons(soft, k);
      this.drawTongues(soft, k);
      // stretched onto the page's canvas, then the sparks on top
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.drawImage(this.soft, 0, 0, this.canvas.width, this.canvas.height);
      ctx.globalCompositeOperation = "lighter";
      this.drawParticles(ctx, dt);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    }

    // A soft light: centre, radii and turn (CSS px, radians), on a canvas with k device px per
    // CSS px. The sprite's 256 px map to 2 * rx by 2 * ry.
    placeGlow(ctx, k, sprite, x, y, rx, ry, turn, alpha) {
      if (alpha <= 0.002) return;
      ctx.globalAlpha = Math.min(1, alpha);
      const c = Math.cos(turn), sn = Math.sin(turn), u = 2 / 256;
      ctx.setTransform(k * c * rx * u, k * sn * rx * u, -k * sn * ry * u, k * c * ry * u, k * x, k * y);
      ctx.drawImage(sprite, -128, -128);
    }

    drawAir(ctx, k) {
      const t = this.time, w = this.w, h = this.h, o = this.opts;
      for (const g of this.air) {
        const stretch = 0.12 * g.ms.at(t);
        this.placeGlow(ctx, k, this.blob[g.color],
          g.x * w + 0.05 * h * g.mx.at(t), g.y * h + 0.04 * h * g.my.at(t),
          g.rx * h * o.spread * (1 + stretch), g.ry * h * o.spread * (1 - stretch),
          0.2 * g.mr.at(t), g.alpha * o.intensity * (1 + 0.2 * g.ma.at(t)));
      }
    }

    // The fire breathes slowly (real time, whatever the light's speed) and flares on a pop.
    drawFire(ctx, k) {
      const t = this.time, h = this.h, o = this.opts;
      const breath = 1 + 0.1 * this.breath[0].at(this.clock) + 0.05 * this.breath[1].at(this.clock);
      for (const g of this.fire) {
        const stretch = 0.08 * g.ms.at(t);
        this.placeGlow(ctx, k, this.blob[g.color],
          this.fx + (g.dx + 0.012 * g.mx.at(t)) * h, this.fy + (g.dy + 0.008 * g.my.at(t)) * h,
          g.rx * h * o.spread * (1 + stretch), g.ry * h * o.spread * (1 - stretch),
          0.06 * g.mr.at(t), g.alpha * o.intensity * breath * (1 + g.pop * this.flash));
      }
    }

    // Draws a band through the joints (xs, ys), ts thick and as strong, coloured along it by
    // `ramp`. Each slice spans from joint i - 1 to joint i + 1 and fades out towards both ends,
    // so neighbouring slices overlap by half and add up to an even band with no seams. A band
    // across the slot is ts thick up and down; an upright one (a flame) is ts wide.
    drawBand(ctx, k, ramp, n, xs, ys, ts, as, upright) {
      const SW = ramp[0].width, SH = ramp[0].height, last = ramp.length - 1;
      for (let i = 1; i < n; i++) {
        const a = as[i];
        if (a <= 0.003) continue;
        const th = ts[i];
        const ax = (k * (xs[i + 1] - xs[i - 1])) / SW, ay = (k * (ys[i + 1] - ys[i - 1])) / SW;
        ctx.globalAlpha = Math.min(1, a);
        if (upright) ctx.setTransform(ax, ay, (k * th) / SH, 0, k * (xs[i - 1] - th / 2), k * ys[i - 1]);
        else ctx.setTransform(ax, ay, 0, (k * th) / SH, k * xs[i - 1], k * (ys[i - 1] - th / 2));
        ctx.drawImage(ramp[Math.round((i / n) * last)], 0, 0);
      }
    }

    // Less light behind the clock (top left, in design px), so the text stays easy to read.
    keepOut(x, y) {
      const s = this.s, dx = (x - 135 * s) / (170 * s), dy = (y - 100 * s) / (110 * s);
      return 0.3 + 0.7 * smooth(0.6, 1.6, dx * dx + dy * dy);
    }

    drawRibbons(ctx, k) {
      const t = this.time, w = this.w, h = this.h, o = this.opts;
      for (const r of this.ribbons) {
        const len = r.length * w;
        const n = Math.max(8, Math.ceil(len / RIBBON_STEP));
        // this frame's slow changes, the same along the whole ribbon
        const w1 = 1.2 * r.d1.at(t), w2 = 1.5 * r.d2.at(t), tw = 1.5 * r.d3.at(t);
        const y0 = this.fy - (0.07 - 0.03 * r.dy.at(t)) * h;
        const x0 = this.fx + r.start * w * r.dir;
        const amp = r.wave * h * o.spread, thick = r.thick * h * o.spread;
        const base = r.alpha * o.intensity * (1 + 0.3 * r.da.at(t));
        const xs = r.xs, ys = r.ys, ts = r.ts, as = r.as;
        for (let i = 0; i <= n; i++) {
          const s = i / n;
          const grow = 0.25 + s; // the waves grow away from the fire
          xs[i] = x0 + r.dir * s * len;
          // the waves travel outwards, so the light seems to rise out of the fire
          ys[i] = y0 - r.rise * h * Math.pow(s, 1.5)
            + amp * grow * (Math.sin(TAU * (0.75 * s - 0.045 * r.pace * t) + r.p1 + w1)
              + 0.5 * Math.sin(TAU * (1.7 * s - 0.08 * r.pace * t) + r.p2 + w2));
          // the cloth turns: thin where it is seen edge on, and a little brighter there
          const turn = Math.abs(Math.cos(TAU * (r.twist * s - 0.035 * r.pace * t) + r.p3 + tw));
          const face = r.look === "silk" ? 0.18 + 0.82 * turn : 0.7 + 0.3 * turn;
          ts[i] = thick * (0.35 + 0.65 * s) * face;
          as[i] = base * smooth(0, 0.15, s) * (1 - smooth(0.6, 1, s)) * (1 + 0.6 * (1 - face)) * this.keepOut(xs[i], ys[i]);
        }
        this.drawBand(ctx, k, this.ramps[r.look + ":" + r.ramp.join(",")], n, xs, ys, ts, as, false);
      }
    }

    drawTongues(ctx, k) {
      const t = this.time, h = this.h, o = this.opts;
      for (const f of this.tongues) {
        const ramp = this.ramps[f.look + ":" + TONGUE_RAMP.join(",")];
        // a little taller while the fire flares
        const tall = f.height * h * (1 + 0.15 * f.dl.at(t) + 0.2 * this.flash);
        const n = Math.max(6, Math.ceil(tall / TONGUE_STEP));
        const x0 = this.fx + f.dx * h, y0 = this.fy - 0.02 * h, width = f.width * h;
        const base = f.alpha * o.intensity * (1 + 0.3 * this.flash);
        const xs = f.xs, ys = f.ys, ts = f.ts, as = f.as;
        for (let i = 0; i <= n; i++) {
          const s = i / n;
          ys[i] = y0 - s * tall;
          // it sways more towards the tip, in waves that travel up
          xs[i] = x0 + (0.015 + 0.05 * s) * h * s * (Math.sin(TAU * (1.1 * s - 0.32 * f.pace * t) + f.p1)
            + 0.5 * Math.sin(TAU * (2.3 * s - 0.55 * f.pace * t) + f.p2));
          const turn = Math.abs(Math.cos(TAU * (0.9 * s - 0.25 * f.pace * t) + f.p3));
          const face = 0.25 + 0.75 * turn;
          // narrow at the root, widest a little above it, then thinning to the tip
          ts[i] = width * (0.45 + 0.55 * smooth(0, 0.25, s)) * Math.pow(1 - s, 0.75) * face;
          as[i] = base * smooth(0, 0.2, s) * (1 - smooth(0.55, 1, s)) * (1 + 0.5 * (1 - face));
        }
        this.drawBand(ctx, k, ramp, n, xs, ys, ts, as, true);
      }
    }

    // Moves and draws a list of sparks (or embers); dead ones are dropped.
    drawSparks(ctx, list) {
      for (let i = list.length - 1; i >= 0; i--) {
        const e = list[i];
        if (e.age >= e.life) { list[i] = list[list.length - 1]; list.pop(); continue; }
        const x = e.x + Math.sin(TAU * e.freq * e.age + e.phase) * e.sway * Math.min(1, e.age);
        const fade = Math.min(1, e.age / 0.2) * (1 - e.age / e.life);
        const twinkle = 0.75 + 0.25 * Math.sin(TAU * 3 * e.age + e.phase);
        ctx.globalAlpha = Math.min(1, e.bright * fade * twinkle);
        const size = e.r * 6;
        ctx.drawImage(this.sparkSprites[e.sprite], x - size / 2, e.y - size / 2, size, size);
      }
    }

    moveSparks(list, dt) {
      for (const e of list) {
        e.age += dt;
        e.y += e.vy * dt;
        e.x += e.vx * dt;
        e.vy *= 1 - 0.18 * dt;
        e.vx *= 1 - 0.3 * dt;
      }
    }

    drawParticles(ctx, dt) {
      const o = this.opts;
      // a few sparks rise on their own; pops of the fire's sound add more (spark())
      this.sparkDebt += dt * 4 * o.density;
      while (this.sparkDebt >= 1) { this.sparkDebt -= 1; this.addSpark(1, 0.7); }
      this.emberDebt += dt * 0.5 * o.density;
      while (this.emberDebt >= 1) { this.emberDebt -= 1; this.addEmber(1); }
      this.bokehDebt += dt * 0.25 * o.density;
      while (this.bokehDebt >= 1) { this.bokehDebt -= 1; this.addBokeh(); }

      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      for (let i = this.bokeh.length - 1; i >= 0; i--) {
        const b = this.bokeh[i];
        b.age += dt;
        if (b.age >= b.life) { this.bokeh[i] = this.bokeh[this.bokeh.length - 1]; this.bokeh.pop(); continue; }
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        const fade = smooth(0, 2, b.age) * (1 - smooth(b.life - 2.5, b.life, b.age));
        ctx.globalAlpha = b.bright * fade * 0.5;
        ctx.drawImage(this.bokehSprites[b.sprite], b.x - b.r, b.y - b.r, b.r * 2, b.r * 2);
      }
      this.moveSparks(this.sparks, dt);
      this.moveSparks(this.embers, dt);
      this.drawSparks(ctx, this.sparks);
      this.drawSparks(ctx, this.embers);
    }
  }

  root.AmbientScene = Object.assign(root.AmbientScene || {}, { GlowScene, PALETTES });
})(typeof globalThis !== "undefined" ? globalThis : this);

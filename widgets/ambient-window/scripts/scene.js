/* Ambient Window: the campfire scene, drawn on a canvas.
 *
 * The background (sky, three layers of pines, the ground and the logs) is drawn once per size
 * into an offscreen canvas. Each frame adds the firelight, the flames and the embers.
 * Sizes are in design px (the design image is 350 px tall), scaled to the slot's height.
 */
(function (root) {
  "use strict";

  const TAU = Math.PI * 2;
  const FLAME_WIDTH = 0.6; // how much of a flame sprite's width the tongue fills

  // A small seeded random, so the forest is the same every time.
  function seeded(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // A value that wanders smoothly, for the flicker of the flames.
  class Wander {
    constructor(rate) { this.v = Math.random(); this.target = Math.random(); this.rate = rate; this.left = 0; }
    step(dt) {
      this.left -= dt;
      if (this.left <= 0) { this.target = Math.random(); this.left = (0.4 + Math.random()) / this.rate; }
      this.v += (this.target - this.v) * Math.min(1, dt * this.rate * 3);
      return this.v;
    }
  }

  class CampfireScene {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.bg = document.createElement("canvas");
      this.embers = [];
      this.emberDebt = 0;
      this.time = 0;
      this.glow = new Wander(1.2);
      this.flickerFast = new Wander(6);
      // The tongues of the fire: offset from the centre, width, height, which of the three flame
      // sprites it uses (curling left, straight, curling right), and their own motion.
      this.tongues = [
        { x: 0, w: 72, h: 172, shape: 0, phase: 0.0, speed: 1.0, wander: new Wander(2.2) },
        { x: -32, w: 46, h: 112, shape: -1, phase: 1.7, speed: 1.3, wander: new Wander(2.8) },
        { x: 34, w: 50, h: 128, shape: 1, phase: 3.1, speed: 1.15, wander: new Wander(2.5) },
        { x: 10, w: 28, h: 150, shape: 1, phase: 4.4, speed: 1.7, wander: new Wander(3.4) },
        { x: -14, w: 30, h: 132, shape: -1, phase: 2.6, speed: 1.45, wander: new Wander(3.1) },
        { x: -52, w: 26, h: 64, shape: -1, phase: 5.2, speed: 1.9, wander: new Wander(3.8) },
        { x: 54, w: 24, h: 72, shape: 1, phase: 0.9, speed: 2.1, wander: new Wander(4.0) }
      ];
      this.resize();
    }

    resize() {
      const dpr = Math.min(2, Math.max(1, root.devicePixelRatio || 1));
      const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight);
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.bg.width = this.canvas.width;
      this.bg.height = this.canvas.height;
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      this.s = Math.min(w, h) / 350;            // one design px
      this.ground = h - 28 * this.s;            // where the fire stands
      this.fireX = w * 0.54;
      this.drawBackground();
      this.buildSprites();
    }

    // ---- the background, drawn once per size ----

    drawBackground() {
      const ctx = this.bg.getContext("2d"), s = this.s, w = this.w, h = this.h;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, "#112629");
      sky.addColorStop(0.6, "#0d1d20");
      sky.addColorStop(1, "#0a1517");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Three layers of pines: far ones paler and smaller, near ones darker and taller.
      const layers = [
        { color: "#163a35", trunk: "#12302b", min: 150, max: 215, base: 0.9, gap: 46, seed: 11 },
        { color: "#123029", trunk: "#0f2723", min: 175, max: 250, base: 0.95, gap: 70, seed: 23 },
        { color: "#0e231f", trunk: "#0b1c19", min: 210, max: 300, base: 1.0, gap: 120, seed: 37 }
      ];
      for (const layer of layers) {
        const rand = seeded(layer.seed);
        let x = -rand() * layer.gap * s;
        while (x < w + layer.gap * s) {
          // keep the middle of the near layer open, so the fire is not hidden
          const nearMiddle = layer.base === 1.0 && Math.abs(x - this.fireX) < 190 * s;
          if (!nearMiddle) {
            const height = (layer.min + rand() * (layer.max - layer.min)) * s;
            this.drawPine(ctx, x, this.ground + (layer.base - 1) * 40 * s + 6 * s, height, layer.color, layer.trunk, rand);
          }
          x += (layer.gap * (0.6 + rand() * 0.8)) * s;
        }
      }

      // The ground: a low hill, then the dark front.
      ctx.fillStyle = "#0b1916";
      ctx.beginPath();
      ctx.moveTo(0, this.ground - 10 * s);
      ctx.bezierCurveTo(w * 0.25, this.ground - 26 * s, w * 0.6, this.ground - 4 * s, w, this.ground - 18 * s);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#091311";
      ctx.fillRect(0, this.ground + 12 * s, w, h);

      this.drawLogs(ctx);
    }

    drawPine(ctx, x, baseY, height, color, trunk, rand) {
      const s = this.s, width = height * (0.38 + rand() * 0.1);
      ctx.fillStyle = trunk;
      ctx.fillRect(x - 2.2 * s, baseY - height * 0.35, 4.4 * s, height * 0.35);
      ctx.fillStyle = color;
      const tiers = 4;
      for (let k = 0; k < tiers; k++) {
        const top = baseY - height + (height * 0.72) * (k / tiers);
        const bottom = baseY - height * 0.22 - (height * 0.6) * ((tiers - 1 - k) / tiers) * 0.55;
        const half = width * (0.32 + 0.68 * ((k + 1) / tiers)) / 2;
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x + half, bottom);
        ctx.lineTo(x - half, bottom);
        ctx.closePath();
        ctx.fill();
      }
    }

    drawLogs(ctx) {
      const s = this.s, x = this.fireX, y = this.ground;
      // shadow under the fire
      ctx.fillStyle = "rgba(20, 12, 9, 0.85)";
      ctx.beginPath();
      ctx.ellipse(x, y + 6 * s, 120 * s, 13 * s, 0, 0, TAU);
      ctx.fill();
      for (const angle of [0.2, -0.2]) {
        ctx.save();
        ctx.translate(x, y - 6 * s);
        ctx.rotate(angle);
        const len = 150 * s, thick = 15 * s;
        ctx.fillStyle = "#4a2e23";
        ctx.beginPath();
        ctx.roundRect(-len / 2, -thick / 2, len, thick, thick / 2);
        ctx.fill();
        ctx.fillStyle = "rgba(255, 210, 170, 0.08)";
        ctx.fillRect(-len / 2 + thick / 2, -thick / 2 + 2 * s, len - thick, 3 * s);
        ctx.fillStyle = "#6a4332";
        for (const end of [-1, 1]) {
          ctx.beginPath();
          ctx.ellipse(end * (len / 2 - thick * 0.35), 0, thick * 0.32, thick * 0.48, 0, 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // ---- things drawn once and reused every frame ----
    // iCUE runs the drawing (GPU) inside its own process, and filling a new vector shape every
    // frame brings iCUE down after a minute or so (found by trying each part on the device:
    // the flames drawn as paths crashed it, the sprites did not). So, like Rain on Glass, every
    // shape and gradient is drawn once into a small canvas (a sprite) when the size changes, and
    // each frame only places sprites: position, size, a lean, and globalAlpha.

    sprite(width, height, draw) {
      const c = document.createElement("canvas");
      c.width = Math.max(2, Math.round(width));
      c.height = Math.max(2, Math.round(height || width));
      draw(c.getContext("2d"), c.width, c.height);
      return c;
    }

    // A flame shape in unit space (height 1, base at y = 0), w and curl relative to the height.
    flamePath(ctx, w, curl) {
      ctx.beginPath();
      ctx.moveTo(-w / 2, 0);
      ctx.bezierCurveTo(-w / 2, -0.42, curl * 0.5 - w * 0.16, -0.72, curl, -1);
      ctx.bezierCurveTo(curl * 0.5 + w * 0.16, -0.72, w / 2, -0.42, w / 2, 0);
      ctx.quadraticCurveTo(0, w * 0.12, -w / 2, 0);
      ctx.closePath();
    }

    // A flame drawn once: the tongue fills FLAME_WIDTH of the sprite's width, its base at the
    // bottom centre, its tip at the top, curling by `curl` (relative to the height).
    flameSprite(width, height, curl, stops) {
      return this.sprite(width, height, (x, w, h) => {
        x.translate(w / 2, h);
        x.scale(h, h);
        const g = x.createLinearGradient(0, 0, 0, -1);
        for (const [at, color] of stops) g.addColorStop(at, color);
        x.fillStyle = g;
        this.flamePath(x, (w * FLAME_WIDTH) / h, curl);
        x.fill();
      });
    }

    buildSprites() {
      const s = this.s, dpr = this.dpr;
      // the firelight on the trees: a soft warm circle
      this.litSprite = this.sprite(660 * s * dpr, 0, (x, n) => {
        const c = n / 2, g = x.createRadialGradient(c, c, n * 0.015, c, c, c);
        g.addColorStop(0, "rgba(255, 150, 70, 0.22)");
        g.addColorStop(0.45, "rgba(230, 110, 50, 0.08)");
        g.addColorStop(1, "rgba(230, 110, 50, 0)");
        x.fillStyle = g;
        x.fillRect(0, 0, n, n);
      });
      // the pool of light on the ground (drawn squashed into an ellipse)
      this.poolSprite = this.sprite(300 * s * dpr, 0, (x, n) => {
        const c = n / 2, g = x.createRadialGradient(c, c, n * 0.013, c, c, c);
        g.addColorStop(0, "rgba(255, 170, 90, 0.35)");
        g.addColorStop(1, "rgba(255, 140, 60, 0)");
        x.fillStyle = g;
        x.fillRect(0, 0, n, n);
      });
      // an ember: a bright dot with a faint glow, in two warm colours
      this.emberSprites = ["255, 190, 80", "255, 135, 50"].map((rgb) => this.sprite(32, 0, (x, n) => {
        const c = n / 2, g = x.createRadialGradient(c, c, 0, c, c, c);
        g.addColorStop(0, `rgba(${rgb}, 0.95)`);
        g.addColorStop(0.22, `rgba(${rgb}, 0.8)`);
        g.addColorStop(0.32, `rgba(${rgb}, 0.12)`);
        g.addColorStop(1, `rgba(${rgb}, 0)`);
        x.fillStyle = g;
        x.fillRect(0, 0, n, n);
      }));
      // flame tongues: one straight and two that curl to each side, and the bright core
      const fw = 80 * s * dpr, fh = 180 * s * dpr;
      const flame = [[0, "rgba(250, 170, 80, 0.55)"], [0.4, "rgba(235, 120, 50, 0.5)"], [0.8, "rgba(210, 80, 35, 0.22)"], [1, "rgba(200, 70, 30, 0)"]];
      const core = [[0, "rgba(255, 244, 205, 0.7)"], [0.55, "rgba(255, 214, 140, 0.45)"], [1, "rgba(255, 190, 110, 0)"]];
      this.flameSprites = [-0.09, 0, 0.09].map((curl) => this.flameSprite(fw, fh, curl, flame));
      this.coreSprite = this.flameSprite(fw, fh, 0, core);
    }

    // ---- each frame ----

    frame(dt) {
      this.time += dt;
      const ctx = this.ctx, s = this.s, dpr = this.dpr;
      const glow = 0.75 + 0.25 * this.glow.step(dt);
      const flicker = 0.85 + 0.15 * this.flickerFast.step(dt);
      const light = glow * flicker;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.drawImage(this.bg, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // firelight on the trees and the ground
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = light;
      const lr = 330 * s;
      ctx.drawImage(this.litSprite, this.fireX - lr, this.ground - 50 * s - lr, lr * 2, lr * 2);
      ctx.drawImage(this.poolSprite, this.fireX - 170 * s, this.ground + 4 * s - 30 * s, 340 * s, 60 * s);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";

      this.drawFlames(ctx, dt, light);
      this.drawEmbers(ctx, dt);
    }

    // Places a flame sprite: its base centre at (x, base), w wide and h tall (CSS px), its tip
    // leaning `lean` px sideways (a shear, so the base stays put).
    placeFlame(ctx, sprite, x, base, w, h, lean) {
      const dpr = this.dpr, sw = sprite.width, sh = sprite.height;
      const sx = (w * dpr) / (sw * FLAME_WIDTH), sy = (h * dpr) / sh;
      ctx.setTransform(sx, 0, -(lean * dpr) / sh, sy, x * dpr, base * dpr);
      ctx.drawImage(sprite, -sw / 2, -sh);
    }

    drawFlames(ctx, dt, light) {
      const s = this.s, base = this.ground - 12 * s, t = this.time;
      ctx.globalCompositeOperation = "lighter";
      for (const tg of this.tongues) {
        const wv = tg.wander.step(dt);
        const lift = 0.72 + 0.16 * Math.sin(TAU * 1.3 * tg.speed * t + tg.phase) + 0.08 * Math.sin(TAU * 3.1 * tg.speed * t + tg.phase * 2) + 0.18 * wv;
        const h = tg.h * s * lift * (0.9 + 0.1 * light);
        const sway = (9 * Math.sin(TAU * 0.7 * tg.speed * t + tg.phase) + 5 * Math.sin(TAU * 2.3 * tg.speed * t + tg.phase * 3)) * s;
        const w = tg.w * s * (0.92 + 0.08 * Math.sin(TAU * 1.7 * t + tg.phase));
        this.placeFlame(ctx, this.flameSprites[tg.shape + 1], this.fireX + tg.x * s, base, w, h, sway);
        tg.lastSway = sway;
        tg.lastH = h;
      }
      // the bright core near the logs
      const main = this.tongues[0];
      this.placeFlame(ctx, this.coreSprite, this.fireX + main.lastSway * 0.15, base, main.w * s * 0.62, main.lastH * 0.5, main.lastSway * 0.4);
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.globalCompositeOperation = "source-over";
    }

    drawEmbers(ctx, dt) {
      const s = this.s;
      // about 10 new embers a second, rising from the flames
      this.emberDebt += dt * 10;
      while (this.emberDebt >= 1) {
        this.emberDebt -= 1;
        if (this.embers.length >= 120) continue;
        this.embers.push({
          x: this.fireX + (Math.random() - 0.5) * 80 * s,
          y: this.ground - (40 + Math.random() * 90) * s,
          vy: -(28 + Math.random() * 50) * s,
          vx: (Math.random() - 0.5) * 16 * s,
          sway: (4 + Math.random() * 10) * s,
          freq: 0.3 + Math.random() * 0.9,
          phase: Math.random() * TAU,
          age: 0,
          life: 2.2 + Math.random() * 3.2,
          r: (0.45 + Math.random() * 0.8) * s,
          sprite: this.emberSprites[Math.random() < 0.5 ? 0 : 1]
        });
      }
      ctx.globalCompositeOperation = "lighter";
      for (let i = this.embers.length - 1; i >= 0; i--) {
        const e = this.embers[i];
        e.age += dt;
        if (e.age >= e.life) { this.embers[i] = this.embers[this.embers.length - 1]; this.embers.pop(); continue; }
        e.y += e.vy * dt;
        e.x += e.vx * dt;
        e.vy *= 1 - 0.15 * dt;
        const x = e.x + Math.sin(TAU * e.freq * e.age + e.phase) * e.sway;
        const fade = Math.min(1, e.age / 0.25) * (1 - e.age / e.life);
        const twinkle = 0.65 + 0.35 * Math.sin(TAU * 5 * e.age + e.phase);
        ctx.globalAlpha = fade * twinkle;
        const size = e.r * 4.4;
        ctx.drawImage(e.sprite, x - size / 2, e.y - size / 2, size, size);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    }
  }

  root.AmbientScene = Object.assign(root.AmbientScene || {}, { CampfireScene });
})(typeof globalThis !== "undefined" ? globalThis : this);

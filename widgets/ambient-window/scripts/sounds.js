/* Ambient Window: the five ambient sounds, made live with no recordings.
 *
 * Each sound is a generator that writes the next block of stereo samples. The engine plays the
 * blocks back to back, sample exact, through one GainNode per sound: a sound is one continuous
 * stream that never repeats, and a volume change applies at once. Changes to a generator's
 * settings apply from its next block.
 *
 * Levels: at its default settings and full volume, each continuous sound is about -20 dBFS RMS.
 * A compressor after the master volume keeps any mix from clipping.
 */
(function (root) {
  "use strict";

  const TAU = Math.PI * 2;

  // Wind layer levels.
  const ROAR = 1.8, HOWL = 5.6, HISS = 0.8;

  function noise() {
    return Math.random() * 2 - 1;
  }

  function panGains(pan) {
    // pan 0..1 (left..right), equal power
    return [Math.cos(pan * Math.PI / 2), Math.sin(pan * Math.PI / 2)];
  }

  // ---- small DSP blocks ----

  class OnePole {
    constructor(fc, sr) { this.y = 0; this.set(fc, sr); }
    set(fc, sr) { this.a = 1 - Math.exp(-TAU * fc / sr); }
    run(x) { this.y += this.a * (x - this.y); return this.y; }
  }

  // RBJ biquad, transposed direct form II.
  class Biquad {
    constructor() { this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0; this.z1 = 0; this.z2 = 0; }
    coeffs(b0, b1, b2, a0, a1, a2) {
      this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
      return this;
    }
    lowpass(f, q, sr) {
      const w = TAU * f / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q);
      return this.coeffs((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al);
    }
    highpass(f, q, sr) {
      const w = TAU * f / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q);
      return this.coeffs((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al);
    }
    bandpass(f, q, sr) {
      const w = TAU * f / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q);
      return this.coeffs(al, 0, -al, 1 + al, -2 * c, 1 - al);
    }
    run(x) {
      const y = this.b0 * x + this.z1;
      this.z1 = this.b1 * x - this.a1 * y + this.z2;
      this.z2 = this.b2 * x - this.a2 * y;
      return y;
    }
  }

  // Pink noise (Paul Kellet's filter).
  class Pink {
    constructor() { this.b = [0, 0, 0, 0, 0, 0, 0]; }
    run() {
      const w = noise(), b = this.b;
      b[0] = 0.99886 * b[0] + w * 0.0555179;
      b[1] = 0.99332 * b[1] + w * 0.0750759;
      b[2] = 0.96900 * b[2] + w * 0.1538520;
      b[3] = 0.86650 * b[3] + w * 0.3104856;
      b[4] = 0.55000 * b[4] + w * 0.5329522;
      b[5] = -0.7616 * b[5] - w * 0.0168980;
      const out = b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362;
      b[6] = w * 0.115926;
      return out * 0.11;
    }
  }

  // Brown noise (leaky integrator).
  class Brown {
    constructor() { this.y = 0; }
    run() { this.y = (this.y + 0.02 * noise()) / 1.02; return this.y * 3.5; }
  }

  // A value in 0..1 that wanders toward new random targets, for flicker and gusts.
  class Drift {
    constructor(seconds, sr) { this.v = Math.random(); this.target = Math.random(); this.left = 0; this.set(seconds, sr); }
    set(seconds, sr) { this.a = 1 - Math.exp(-1 / (seconds * sr)); this.hold = Math.max(1, Math.round(seconds * sr)); }
    run() {
      if (--this.left <= 0) { this.target = Math.random(); this.left = this.hold * (0.5 + Math.random()); }
      this.v += this.a * (this.target - this.v);
      return this.v;
    }
  }

  // Short decaying sounds (rain drops, fire crackles). Each one is noise or a rising sine,
  // shaped by an exponential decay, panned once. A grain with "attack" starts from silence:
  // its shape is the difference of the decay and a faster attack decay, which rounds the click.
  class Grains {
    constructor(max) { this.list = []; this.max = max; }
    add(grain) { if (this.list.length < this.max) this.list.push(grain); }
    // Adds this sample of every grain into out[0] (left) and out[1] (right).
    run(out) {
      const list = this.list;
      for (let i = list.length - 1; i >= 0; i--) {
        const g = list[i];
        let e = g.env;
        if (g.attack) {
          e -= g.attackEnv;
          g.attackEnv *= g.attack;
        }
        let s;
        if (g.filter) {
          s = g.filter.run(noise() * e);
        } else {
          g.phase += g.step;
          g.step += g.rise;
          s = Math.sin(g.phase) * e;
        }
        g.env *= g.decay;
        out[0] += s * g.gl;
        out[1] += s * g.gr;
        if (g.env < 1e-4) { list[i] = list[list.length - 1]; list.pop(); }
      }
    }
  }

  function decayFor(seconds, sr) {
    return Math.exp(-1 / (seconds * sr));
  }

  // ---- the five sounds ----

  // Rain: a soft wash of filtered pink noise, plus drops. A drop is either a tick (a short burst
  // of noise ringing at a random pitch) or a plink (a short sine whose pitch rises, like a drop
  // falling into water). "plink" sets how many drops are plinks.
  class Rain {
    constructor(sr) {
      this.sr = sr;
      this.p = { density: 0.55, wash: 0.5, plink: 0.2, brightness: 0.5 };
      this.pink = [new Pink(), new Pink()];
      this.hp = [new Biquad(), new Biquad()];
      this.lp = [new Biquad(), new Biquad()];
      this.swell = new Drift(3, sr);
      this.drops = new Grains(64);
      this.out = [0, 0];
      this.apply();
    }
    set(p) { Object.assign(this.p, p); this.apply(); }
    apply() {
      const sr = this.sr, b = this.p.brightness;
      for (let c = 0; c < 2; c++) {
        this.hp[c].highpass(350, 0.7, sr);
        this.lp[c].lowpass(2500 + 7000 * b, 0.7, sr);
      }
      this.rate = 20 + 480 * this.p.density * this.p.density; // drops per second
    }
    spawn() {
      const sr = this.sr, b = this.p.brightness;
      const amp = Math.pow(Math.random(), 2.5);
      const [gl, gr] = panGains(Math.random());
      if (Math.random() < this.p.plink) {
        // The pitch rises by 10-30% over the time the plip is heard (about 4 decay times).
        // A bigger or slower rise sounds like a laser rather than water.
        const f = 700 + Math.random() * 1600 * (0.6 + b);
        const life = 0.0025 + Math.random() * 0.005;
        const step = TAU * f / sr;
        this.drops.add({ phase: 0, step, rise: step * (0.1 + Math.random() * 0.2) / (4 * life * sr), env: amp * 0.3, decay: decayFor(life, sr), gl, gr });
      } else {
        const f = 1200 + Math.random() * 5200 * (0.5 + b);
        this.drops.add({ filter: new Biquad().bandpass(f, 2 + Math.random() * 6, sr), env: amp * 1.1, decay: decayFor(0.0015 + Math.random() * 0.006, sr), gl, gr });
      }
    }
    render(L, R, n) {
      const chance = this.rate / this.sr, wash = this.p.wash * 0.9, out = this.out;
      for (let i = 0; i < n; i++) {
        if (Math.random() < chance) this.spawn();
        const m = (0.75 + 0.25 * this.swell.run()) * wash;
        out[0] = this.lp[0].run(this.hp[0].run(this.pink[0].run())) * m;
        out[1] = this.lp[1].run(this.hp[1].run(this.pink[1].run())) * m;
        this.drops.run(out);
        L[i] = out[0] * 1.8;
        R[i] = out[1] * 1.8;
      }
    }
  }

  // Campfire: a low roar that flickers, a little hiss, and the crackling of the wood:
  //   - crackles: soft-edged ticks, mostly quiet with a few loud ones, often in quick clusters.
  //     "tone" sets how high they ring (1.4-5.5 kHz at the default),
  //   - fizz: many tiny, very quiet ticks that keep the crackling from sounding like isolated clicks,
  //   - pops: now and then a short crack with a small knock under it, then a trail of sparks
  //     that gets quieter.
  // The crackling goes through a gentle lowpass so it never gets sharp.
  class Fire {
    constructor(sr) {
      this.sr = sr;
      this.p = { roar: 0.6, hiss: 0.3, crackle: 0.5, tone: 0.5, pops: 0.35 };
      this.brown = [new Brown(), new Brown()];
      this.lp = [new Biquad(), new Biquad()];
      this.pink = [new Pink(), new Pink()];
      this.bp = [new Biquad(), new Biquad()];
      this.flickerFast = new Drift(0.3, sr);
      this.flickerSlow = new Drift(2.5, sr);
      this.sparks = new Grains(96);
      this.sparkOut = [0, 0];
      this.sparkLp = [new OnePole(5500, sr), new OnePole(5500, sr)];
      this.cluster = 0;      // crackles left in the current cluster
      this.clusterWait = 0;  // samples until the next one
      this.trail = 0;        // sparks left after a pop
      this.trailWait = 0;
      this.trailAmp = 0;
      this.out = [0, 0];
      this.apply();
    }
    set(p) { Object.assign(this.p, p); this.apply(); }
    apply() {
      const sr = this.sr;
      for (let c = 0; c < 2; c++) {
        this.lp[c].lowpass(240 + c * 20, 0.7, sr);
        this.bp[c].bandpass(2800, 0.8, sr);
      }
      this.crackleRate = 1.5 + 22 * Math.pow(this.p.crackle, 1.5); // clusters per second
      this.fizzRate = 10 + 70 * this.p.crackle;                    // tiny ticks per second
      this.popRate = 0.02 + 0.45 * this.p.pops * this.p.pops;      // pops per second
      const t = this.p.tone;
      this.crackleLow = 700 + 1400 * t;   // 0.7-2.1 kHz
      this.crackleHigh = 3000 + 5000 * t; // 3-8 kHz
      this.sparkLp[0].set(4500 + 5000 * t, sr);
      this.sparkLp[1].set(4500 + 5000 * t, sr);
    }
    tick(amp, fLow, fHigh, q, decaySeconds, pan) {
      const sr = this.sr;
      const [gl, gr] = panGains(pan);
      this.sparks.add({
        filter: new Biquad().bandpass(fLow + Math.random() * (fHigh - fLow), q, sr),
        env: amp, attackEnv: amp, attack: decayFor(0.00015, sr), decay: decayFor(decaySeconds, sr), gl, gr
      });
    }
    crackle(scale) {
      const amp = scale * (0.12 + 0.88 * Math.pow(Math.random(), 3));
      this.tick(amp * 2.2, this.crackleLow, this.crackleHigh, 1.8 + Math.random() * 1.5, 0.0006 + Math.random() * 0.0018, 0.2 + Math.random() * 0.6);
    }
    fizz() {
      this.tick((0.03 + Math.random() * 0.09) * 2.6, 3000, 7000, 2, 0.0002 + Math.random() * 0.0003, 0.15 + Math.random() * 0.7);
    }
    pop() {
      const sr = this.sr, pan = 0.25 + Math.random() * 0.5;
      const [gl, gr] = panGains(pan);
      const amp = 0.75 + 0.25 * Math.random();
      // the crack
      this.tick(amp * 3.0, 900 + 600 * this.p.tone, 2200 + 1200 * this.p.tone, 0.9, 0.002 + Math.random() * 0.002, pan);
      // a small knock of the wood under it
      this.sparks.add({
        filter: new Biquad().lowpass(220 + Math.random() * 200, 0.7, sr),
        env: amp * 1.9, attackEnv: amp * 1.9, attack: decayFor(0.0005, sr), decay: decayFor(0.012 + Math.random() * 0.008, sr), gl, gr
      });
      // a trail of sparks that gets quieter
      this.trail = 5 + Math.floor(Math.random() * 8);
      this.trailAmp = 0.7;
      this.trailWait = Math.round(sr * (0.015 + Math.random() * 0.025));
    }
    render(L, R, n) {
      const sr = this.sr, p = this.p, out = this.out, spark = this.sparkOut;
      const crackleChance = this.crackleRate / sr, fizzChance = this.fizzRate / sr, popChance = this.popRate / sr;
      for (let i = 0; i < n; i++) {
        const flicker = 0.55 + 0.45 * (0.6 * this.flickerFast.run() + 0.4 * this.flickerSlow.run());
        if (Math.random() < popChance) this.pop();
        if (Math.random() < fizzChance) this.fizz();
        if (this.cluster === 0 && Math.random() < crackleChance) {
          this.cluster = 1 + Math.floor(Math.pow(Math.random(), 2) * 6);
          this.clusterWait = 0;
        }
        if (this.cluster > 0 && --this.clusterWait <= 0) {
          this.crackle(1);
          this.cluster--;
          this.clusterWait = Math.round(sr * (0.002 + Math.random() * 0.025));
        }
        if (this.trail > 0 && --this.trailWait <= 0) {
          this.crackle(this.trailAmp);
          this.trailAmp *= 0.8;
          this.trail--;
          this.trailWait = Math.round(sr * (0.01 + Math.random() * 0.05));
        }
        spark[0] = 0;
        spark[1] = 0;
        this.sparks.run(spark);
        for (let c = 0; c < 2; c++) {
          out[c] = this.lp[c].run(this.brown[c].run()) * p.roar * flicker * 1.1
            + this.bp[c].run(this.pink[c].run()) * p.hiss * (0.4 + 0.6 * flicker) * 0.5
            + this.sparkLp[c].run(spark[c]);
        }
        L[i] = out[0] * 1.17;
        R[i] = out[1] * 1.17;
      }
    }
  }

  // White noise for focus. "tone" goes from bright white noise to soft pink noise.
  class WhiteNoise {
    constructor(sr) {
      this.sr = sr;
      this.p = { tone: 0.4 };
      this.pink = [new Pink(), new Pink()];
      this.lp = [new OnePole(8000, sr), new OnePole(8000, sr)];
      this.apply();
    }
    set(p) { Object.assign(this.p, p); this.apply(); }
    apply() {
      const fc = 16000 - 12000 * this.p.tone;
      this.lp[0].set(fc, this.sr);
      this.lp[1].set(fc, this.sr);
    }
    render(L, R, n) {
      // Equal-power crossfade, so the level stays the same while the tone changes.
      const w = Math.cos(this.p.tone * Math.PI / 2) * 0.19, k = Math.sin(this.p.tone * Math.PI / 2) * 0.53;
      for (let i = 0; i < n; i++) {
        L[i] = this.lp[0].run(w * noise() + k * this.pink[0].run());
        R[i] = this.lp[1].run(w * noise() + k * this.pink[1].run());
      }
    }
  }

  // Wind in three layers that all follow the gusts: a low roar that swells and brightens,
  // a narrow band (a howl) that comes forward and rises in pitch in stronger gusts, and a
  // little hiss at the top of the strongest ones. Gusts come every few seconds, with a quick
  // flutter inside them and a slow change of the overall level. "gust" sets how much it moves.
  class Wind {
    constructor(sr) {
      this.sr = sr;
      this.p = { strength: 0.6, gust: 0.6 };
      this.brown = [new Brown(), new Brown()];
      this.roar = [new Biquad(), new Biquad()];
      this.pink = [new Pink(), new Pink()];
      this.band = [new Biquad(), new Biquad()];
      this.hiss = [new Biquad(), new Biquad()];
      this.gusts = new Drift(2.5, sr);
      this.flutter = new Drift(0.3, sr);
      this.drift = new Drift(8, sr);
      this.count = 0;
      this.roarGain = 0;
      this.bandGain = 0;
      this.hissGain = 0;
      this.apply();
    }
    set(p) { Object.assign(this.p, p); this.apply(); }
    apply() {
      this.hiss[0].highpass(2200, 0.7, this.sr);
      this.hiss[1].highpass(2400, 0.7, this.sr);
    }
    // Moving filters and gains are updated every 32 samples, which is smooth enough for wind.
    update() {
      const sr = this.sr, p = this.p, depth = p.gust;
      const g = this.gusts.v, f = this.flutter.v, d = this.drift.v;
      // Stretch the drifting value so gusts reach clear peaks and lulls.
      const raw = (1 - depth) * 0.5 + depth * (0.75 * g + 0.25 * f);
      const swell = Math.min(1, Math.max(0, (raw - 0.15) / 0.7));
      const level = (0.65 + 0.35 * d) * p.strength;
      this.roar[0].lowpass(130 + 260 * swell, 0.8, sr);
      this.roar[1].lowpass(140 + 270 * swell, 0.8, sr);
      const fc = 250 + 750 * swell, q = 2 + 4 * depth;
      this.band[0].bandpass(fc, q, sr);
      this.band[1].bandpass(fc * 1.06, q, sr);
      this.roarGain = (0.15 + 0.85 * swell) * level;
      this.bandGain = swell * swell * level;
      this.hissGain = swell * swell * swell * level;
    }
    render(L, R, n) {
      for (let i = 0; i < n; i++) {
        this.gusts.run();
        this.flutter.run();
        this.drift.run();
        if (--this.count <= 0) {
          this.update();
          this.count = 32;
        }
        for (let c = 0; c < 2; c++) {
          const pk = this.pink[c].run();
          const v = this.roar[c].run(this.brown[c].run()) * this.roarGain * ROAR
            + this.band[c].run(pk) * this.bandGain * HOWL
            + this.hiss[c].run(pk) * this.hissGain * HISS;
          if (c === 0) L[i] = v; else R[i] = v;
        }
      }
    }
  }

  // Distant thunder: now and then, a low roll made of a few swells, a few seconds long.
  class Thunder {
    constructor(sr) {
      this.sr = sr;
      this.p = { often: 0.4, distance: 0.6 };
      this.brown = [new Brown(), new Brown()];
      this.lp1 = [new Biquad(), new Biquad()];
      this.lp2 = [new Biquad(), new Biquad()];
      this.event = null;
      this.apply();
    }
    set(p) { Object.assign(this.p, p); this.apply(); }
    apply() {
      const fc = 230 - 170 * this.p.distance;
      for (let c = 0; c < 2; c++) {
        this.lp1[c].lowpass(fc, 0.7, this.sr);
        this.lp2[c].lowpass(fc * 1.3, 0.7, this.sr);
      }
      this.rate = (0.5 + 3.5 * this.p.often) / 60; // rolls per second
    }
    // Starts a roll now (the sound lab has a button for this).
    trigger() {
      const length = 4 + Math.random() * 5;
      const swells = [];
      const count = 2 + Math.floor(Math.random() * 4);
      for (let k = 0; k < count; k++) {
        swells.push({ at: Math.random() * length * 0.6, width: 0.4 + Math.random() * 1.2, amp: (1 - k / (count + 1)) * (0.5 + 0.5 * Math.random()) });
      }
      this.event = { t: 0, length, swells, gain: 0.7 + 0.3 * Math.random() };
    }
    envelope(e) {
      let v = 0;
      for (const s of e.swells) {
        const x = (e.t - s.at) / s.width;
        if (x > -3 && x < 6) v += s.amp * (x < 0 ? Math.exp(-x * x * 2) : Math.exp(-x * 0.9));
      }
      const fadeOut = Math.min(1, (e.length - e.t) / 1.5);
      return Math.min(1.2, v) * Math.max(0, fadeOut) * e.gain;
    }
    render(L, R, n) {
      const sr = this.sr;
      for (let i = 0; i < n; i++) {
        if (!this.event && Math.random() < this.rate / sr) this.trigger();
        const e = this.event;
        if (!e) {
          L[i] = 0;
          R[i] = 0;
          continue;
        }
        const env = (i & 31) === 0 || e.env === undefined ? (e.env = this.envelope(e)) : e.env;
        L[i] = this.lp2[0].run(this.lp1[0].run(this.brown[0].run())) * env * 1.6;
        R[i] = this.lp2[1].run(this.lp1[1].run(this.brown[1].run())) * env * 1.6;
        e.t += 1 / sr;
        if (e.t >= e.length) this.event = null;
      }
    }
  }

  const KINDS = ["rain", "fire", "white", "wind", "thunder"];
  const GENERATORS = { rain: Rain, fire: Fire, white: WhiteNoise, wind: Wind, thunder: Thunder };

  // Volume settings run 0..100; the gain follows a curve so the slider feels even.
  function volumeToGain(volume) {
    const v = Math.max(0, Math.min(100, Number(volume) || 0)) / 100;
    return v * v;
  }

  // ---- the engine: plays the generators through Web Audio ----

  const BLOCK = 0.25; // seconds per block
  const AHEAD = 0.75; // seconds queued ahead of the playhead

  class Engine {
    constructor(actx) {
      this.actx = actx;
      this.sr = actx.sampleRate;
      this.limiter = actx.createDynamicsCompressor();
      this.limiter.threshold.value = -8;
      this.limiter.knee.value = 6;
      this.limiter.ratio.value = 8;
      this.limiter.attack.value = 0.003;
      this.limiter.release.value = 0.25;
      this.master = actx.createGain();
      this.master.gain.value = 0;
      this.master.connect(this.limiter);
      this.limiter.connect(actx.destination);
      this.masterVolume = 80;
      this.muted = false;
      this.voices = {};
      for (const kind of KINDS) {
        const gain = actx.createGain();
        gain.gain.value = 0;
        gain.connect(this.master);
        this.voices[kind] = { kind, gen: new GENERATORS[kind](this.sr), gain, volume: 0, until: 0 };
      }
      this.timer = null;
      this.renderMs = 0; // average time to render one block of every playing sound
      this.applyMaster();
    }

    start() {
      if (this.timer) return;
      this.pump();
      this.timer = setInterval(() => this.pump(), 100);
    }

    stop() {
      clearInterval(this.timer);
      this.timer = null;
    }

    setVolume(kind, volume) {
      const v = this.voices[kind];
      v.volume = Number(volume) || 0;
      v.gain.gain.setTargetAtTime(volumeToGain(v.volume), this.actx.currentTime, 0.08);
    }

    setMasterVolume(volume) {
      this.masterVolume = Number(volume) || 0;
      this.applyMaster();
    }

    setMuted(muted) {
      this.muted = !!muted;
      this.applyMaster();
    }

    applyMaster() {
      const target = this.muted ? 0 : volumeToGain(this.masterVolume);
      this.master.gain.setTargetAtTime(target, this.actx.currentTime, 0.1);
    }

    setParams(kind, params) {
      this.voices[kind].gen.set(params);
    }

    params(kind) {
      return Object.assign({}, this.voices[kind].gen.p);
    }

    thunderNow() {
      this.voices.thunder.gen.trigger();
    }

    pump() {
      const now = this.actx.currentTime;
      const n = Math.round(BLOCK * this.sr);
      const t0 = performance.now();
      let blocks = 0;
      for (const kind of KINDS) {
        const v = this.voices[kind];
        if (v.volume <= 0 && v.gain.gain.value < 0.0005) {
          v.until = 0; // silent: render nothing, start again on time when turned up
          continue;
        }
        if (v.until < now) v.until = now + 0.05;
        while (v.until < now + AHEAD) {
          const buffer = this.actx.createBuffer(2, n, this.sr);
          v.gen.render(buffer.getChannelData(0), buffer.getChannelData(1), n);
          const source = this.actx.createBufferSource();
          source.buffer = buffer;
          source.connect(v.gain);
          source.start(v.until);
          v.until += n / this.sr;
          blocks++;
        }
      }
      if (blocks > 0) {
        const ms = (performance.now() - t0) / blocks;
        this.renderMs = this.renderMs ? this.renderMs * 0.9 + ms * 0.1 : ms;
      }
    }
  }

  const api = { KINDS, GENERATORS, Engine, volumeToGain };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.AmbientSound = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);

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

  // Campfire layer levels.
  const FIRE_ROAR = 0.53, FIRE_BODY = 0.9, FIRE_HISS = 0.5, FIRE_SIZZLE = 0.2, FIRE_AIR = 0.035, CRACKLE = 2.9, FIZZ = 1.0, POP = 0.85, FIRE_OUT = 1.47, FIRE_LIMIT = 0.9, CRACKLE_SPREAD = 1.2, PUFF = 1.15;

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
  // A grain may have a second filter ("filter2", for example its own lowpass), run after the first.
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
        if (g.filter2) s = g.filter2.run(s);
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
      this.rate = 500 * this.p.density * this.p.density; // drops per second (none at 0)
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

  // Campfire, a balanced mix of two earlier versions (the user's choice): the warm, woody fire of
  // e06f806 and the brighter fire of 1a524dc that was tuned to a reference recording.
  //   - bed: a low roar of the flames, a warm body around 430 Hz that flutters, a soft hiss around
  //     1.6 kHz, a quieter sizzle around 4 kHz and a little air above 10 kHz
  //     ("roar" sets the roar and body, "hiss" the hiss, sizzle and air). The roar comes in
  //     swells, "bo, bo-bo-bo": runs of 2-7 swells 60-180 ms apart, then a short rest. Each swell
  //     is different: it rises in 5-30 ms, fades over 0.04-0.18 s (time constant) and opens the
  //     roar's lowpass by its own amount from a pitch that slowly moves (70-130 Hz),
  //     as measured from a video of a real campfire ("puff" sets how much the roar swells;
  //     at 0 it is the steady roar of before),
  //   - crackles: each one is a bright burst above about 1 kHz, a soft-edged tick at a random
  //     pitch, and some wood under them, with no ringing; they come at an uneven but steady pace
  //     and now and then in a short, loose cluster. Each crackle has its own brightness, spread
  //     around "tone": at the default the darkest and the brightest both come up,
  //   - fizz: many tiny, very quiet ticks around 2.5-5.5 kHz ("fizz" sets how many),
  //     pops, splits and fizz go through a lowpass at 6 kHz, as they did in e06f806,
  //   - pops (from e06f806): a sharp high attack over a short low-mid knock, then a trail of sparks,
  //   - splits (from e06f806): a few short, irregular bursts at 0.6-3.5 kHz, like a log cracking
  //     ("pops" sets how often pops and splits come).
  // Every rate is zero when its setting is zero. Filters stay at a low Q so nothing rings like an
  // electronic resonance. A soft limit rounds off only the rare loudest crackles.
  class Fire {
    constructor(sr) {
      this.sr = sr;
      this.p = { roar: 0.6, puff: 0.7, hiss: 0.4, crackle: 0.5, tone: 0.5, pops: 0.35, fizz: 0.5 };
      this.brown = [new Brown(), new Brown()];
      this.roarHp = [new Biquad(), new Biquad()];
      this.roarLp = [new Biquad(), new Biquad()];
      this.pink = [new Pink(), new Pink()];
      this.body = [new Biquad(), new Biquad()];
      this.hissBp = [new Biquad(), new Biquad()];
      this.sizzle = [new Biquad(), new Biquad()];
      this.air = [new Biquad(), new Biquad()];
      this.flickerFast = new Drift(0.3, sr);
      this.flickerSlow = new Drift(2.5, sr);
      this.flutter = new Drift(0.12, sr);
      this.puffs = [];       // the swells of the roar now playing
      this.nextPuff = 0;     // samples until the next swell
      this.puffRun = 0;      // swells left in the current run
      this.puffCount = 0;    // samples until the roar's lowpass is moved again
      this.puffOpen = 0;     // how far the swells now playing open the lowpass
      this.puffTilt = 0;     // how differently they open it left and right
      this.roarCenter = new Drift(1.2, sr); // the slowly moving pitch the swells start from
      this.sparks = new Grains(192);
      this.sparkOut = [0, 0];
      this.nextCrackle = 0;  // samples until the next crackle (or short cluster)
      this.cluster = 0;      // crackles left in the current cluster
      this.clusterWait = 0;  // samples until the next one
      this.trail = 0;        // sparks left after a pop
      this.trailWait = 0;
      this.trailAmp = 0;
      this.split = 0;        // bursts left in the current split
      this.splitWait = 0;
      this.splitAmp = 0;
      this.splitPan = 0.5;
      this.out = [0, 0];
      // The crackles, pops and splits of the block being rendered: the sample they start at, the
      // kind, and how strong (0..1). The engine passes them on so the scene can follow the sound.
      this.events = [];
      this.at = 0;
      this.apply();
    }
    set(p) { Object.assign(this.p, p); this.apply(); }
    apply() {
      const sr = this.sr;
      for (let c = 0; c < 2; c++) {
        this.roarHp[c].highpass(55, 0.7, sr);
        this.roarLp[c].lowpass(240 + c * 20, 0.7, sr);
        this.body[c].bandpass(430 + c * 40, 0.6, sr);
        this.hissBp[c].bandpass(1600, 0.7, sr);
        this.sizzle[c].bandpass(4000 + c * 300, 1.2, sr);
        this.air[c].highpass(10000, 0.7, sr);
      }
      this.crackleRate = 17 * Math.pow(this.p.crackle, 1.2);      // crackles (or clusters) per second
      this.crackleMean = this.crackleRate > 0 ? sr / this.crackleRate : Infinity; // samples between them
      if (this.crackleRate <= 0) this.nextCrackle = Infinity;
      else if (!(this.nextCrackle <= this.crackleMean * 2)) this.nextCrackle = Math.round(this.crackleMean * Math.random());
      this.fizzRate = (10 + 90 * this.p.crackle) * 2 * this.p.fizz; // tiny ticks per second
      this.popRate = 0.5 * this.p.pops * this.p.pops;             // pops per second
      this.splitRate = 0.35 * this.p.pops * this.p.pops;          // splits per second
    }
    // Schedules the swells of the roar and returns how swollen it is now (about 0 to 1.5).
    puffStep() {
      const sr = this.sr;
      if (--this.nextPuff <= 0) {
        if (this.puffRun <= 0) this.puffRun = 2 + Math.floor(Math.pow(Math.random(), 1.2) * 6);
        // Every swell is different: its loudness, how fast it rises and fades, how far it opens
        // the lowpass, and how differently left and right, so no two sound the same.
        const amp = (0.45 + 0.55 * Math.random()) * 1.9;
        this.puffs.push({
          env: amp, attackEnv: amp,
          attack: decayFor(0.005 + Math.random() * 0.025, sr), decay: decayFor(0.04 + Math.random() * 0.14, sr),
          open: 0.5 + Math.random() * 1.7, tilt: Math.random() * 0.2 - 0.1
        });
        this.puffRun--;
        this.nextPuff = Math.round(sr * (this.puffRun > 0 ? 0.06 + Math.random() * 0.12 : 0.06 + Math.random() * 0.2));
      }
      let sum = 0, open = 0, tilt = 0;
      for (let k = this.puffs.length - 1; k >= 0; k--) {
        const s = this.puffs[k];
        const e = s.env - s.attackEnv;
        sum += e;
        open += e * s.open;
        tilt += e * s.tilt;
        s.env *= s.decay;
        s.attackEnv *= s.attack;
        if (s.env < 1e-3) { this.puffs[k] = this.puffs[this.puffs.length - 1]; this.puffs.pop(); }
      }
      this.puffOpen = open;
      this.puffTilt = sum > 0 ? tilt / sum : 0;
      return sum;
    }
    grain(amp, filter, attackSeconds, decaySeconds, pan, filter2) {
      const sr = this.sr;
      const [gl, gr] = panGains(pan);
      this.sparks.add({ filter, filter2, env: amp, attackEnv: amp, attack: decayFor(attackSeconds, sr), decay: decayFor(decaySeconds, sr), gl, gr });
    }
    crackle(scale) {
      const sr = this.sr;
      const amp = scale * (0.2 + 0.8 * Math.pow(Math.random(), 2)) * CRACKLE;
      const pan = 0.2 + Math.random() * 0.6;
      // This crackle's brightness b (0..1), spread around "tone". With the default spread, a tone of
      // 0.5 gives crackles from the darkest (what tone 0 used to give) to the brightest (tone 1),
      // with a few at each end.
      const b = Math.min(1, Math.max(0, this.p.tone + (Math.random() - 0.5) * CRACKLE_SPREAD));
      this.note("crackle", amp / CRACKLE);
      const f = 1000 + 1200 * b + Math.random() * (1500 + 2300 * b); // 1-2.5 kHz ... 2.2-6 kHz
      const top = 5000 + 9000 * b;                                   // its lowpass: 5 ... 14 kHz
      // the bright burst
      this.grain(amp * 0.38, new Biquad().highpass(900 + Math.random() * 1600, 0.6, sr), 0.0001, 0.0005 + Math.random() * 0.0015, pan, new OnePole(top, sr));
      // the soft-edged tick
      this.grain(amp * 0.6, new Biquad().bandpass(f, 0.8 + Math.random() * 0.5, sr), 0.00015, 0.0006 + Math.random() * 0.0014, pan, new OnePole(top, sr));
      // the wood under them: broad and a little longer
      this.grain(amp * 0.55, new Biquad().bandpass(500 + Math.random() * 2000, 0.5, sr), 0.0003, 0.001 + Math.random() * 0.002, pan);
    }
    fizz() {
      this.grain((0.02 + Math.random() * 0.05) * FIZZ, new Biquad().bandpass(2500 + Math.random() * 3000, 1, this.sr), 0.00015, 0.0002 + Math.random() * 0.0003, 0.15 + Math.random() * 0.7, new OnePole(6000, this.sr));
    }
    // The pop of e06f806, at the same loudness it had there.
    pop() {
      const sr = this.sr, pan = 0.25 + Math.random() * 0.5;
      const amp = (0.75 + 0.25 * Math.random()) * POP;
      this.note("pop", amp / POP);
      // a sharp high attack
      this.grain(amp * 1.8, new Biquad().bandpass(2500 + Math.random() * 2500, 0.7, sr), 0.0001, 0.0008 + Math.random() * 0.0007, pan, new OnePole(6000, sr));
      // a short low-mid knock under it
      this.grain(amp * 2.05, new Biquad().bandpass(250 + Math.random() * 400, 0.8, sr), 0.0005, 0.006 + Math.random() * 0.008, pan);
      // then a trail of sparks that gets quieter
      this.trail = 5 + Math.floor(Math.random() * 8);
      this.trailAmp = 0.7;
      this.trailWait = Math.round(sr * (0.015 + Math.random() * 0.025));
    }
    startSplit() {
      this.split = 3 + Math.floor(Math.random() * 5);
      this.splitAmp = 0.5 + 0.5 * Math.random();
      this.splitPan = 0.2 + Math.random() * 0.6;
      this.splitWait = 0;
    }
    // A burst of a split, as in e06f806.
    burst(amp) {
      this.note("split", amp);
      this.grain(amp * POP * 1.9, new Biquad().bandpass(600 + Math.random() * 2900, 0.6, this.sr), 0.0002, 0.0015 + Math.random() * 0.0035, this.splitPan, new OnePole(6000, this.sr));
    }
    // Keeps an event for the scene. It uses no random numbers, so the sound stays the same.
    note(kind, strength) {
      if (this.events.length < 64) this.events.push({ at: this.at, kind, strength });
    }
    // Plays one event now, so each can be heard on its own in the sound lab.
    audition(what) {
      if (what === "crackle") this.crackle(1);
      else if (what === "pop") this.pop();
      else if (what === "split") this.startSplit();
    }
    render(L, R, n) {
      const sr = this.sr, p = this.p, out = this.out, spark = this.sparkOut;
      const fizzChance = this.fizzRate / sr;
      const popChance = this.popRate / sr, splitChance = this.splitRate / sr;
      for (let i = 0; i < n; i++) {
        this.at = i;
        const flicker = 0.55 + 0.45 * (0.6 * this.flickerFast.run() + 0.4 * this.flickerSlow.run());
        const flutter = 0.6 + 0.4 * this.flutter.run();
        // The roar's swells: louder and a little brighter while a swell is up.
        const puff = this.puffStep(), depth = p.puff, center = 70 + 60 * this.roarCenter.run();
        if (--this.puffCount <= 0) {
          const opened = Math.min(400, center * (1 + Math.min(2.5, this.puffOpen)));
          const cut = opened * depth + 240 * (1 - depth);
          this.roarLp[0].lowpass(cut, 0.65, sr);
          this.roarLp[1].lowpass(cut * (1.04 + this.puffTilt), 0.65, sr);
          this.puffCount = 32;
        }
        const swell = (1 - 0.5 * depth) + depth * PUFF * puff;
        if (Math.random() < popChance) this.pop();
        if (this.split === 0 && Math.random() < splitChance) this.startSplit();
        if (this.split > 0 && --this.splitWait <= 0) {
          this.burst(this.splitAmp * (0.4 + 0.6 * Math.random()));
          this.split--;
          this.splitWait = Math.round(sr * (0.004 + Math.random() * 0.031));
        }
        if (Math.random() < fizzChance) this.fizz();
        // Crackles come at an uneven but steady pace (0.35-1.65 times the average gap, and now
        // and then a pause twice as long). About one in six is a short cluster of two or three.
        if (--this.nextCrackle <= 0) {
          this.cluster = Math.random() < 0.16 ? 2 + Math.floor(Math.random() * 2) : 1;
          this.clusterWait = 0;
          this.nextCrackle = Math.round(this.crackleMean * (0.35 + 1.3 * Math.random()) * (Math.random() < 0.1 ? 2 : 1));
        }
        if (this.cluster > 0 && --this.clusterWait <= 0) {
          this.crackle(1);
          this.cluster--;
          this.clusterWait = Math.round(sr * (0.015 + Math.random() * 0.04));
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
          const br = this.brown[c].run(), pk = this.pink[c].run(), wh = noise();
          out[c] = this.roarLp[c].run(this.roarHp[c].run(br)) * p.roar * (0.7 + 0.3 * flicker) * swell * FIRE_ROAR
            + this.body[c].run(pk) * p.roar * flicker * flutter * (1 - 0.4 * depth + 0.6 * depth * Math.min(1.5, puff)) * FIRE_BODY
            + this.hissBp[c].run(pk) * p.hiss * (0.4 + 0.6 * flicker) * FIRE_HISS
            + this.sizzle[c].run(wh) * p.hiss * (0.5 + 0.5 * flutter) * FIRE_SIZZLE
            + this.air[c].run(wh) * p.hiss * FIRE_AIR
            + spark[c];
        }
        L[i] = FIRE_LIMIT * Math.tanh(out[0] * FIRE_OUT / FIRE_LIMIT);
        R[i] = FIRE_LIMIT * Math.tanh(out[1] * FIRE_OUT / FIRE_LIMIT);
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
      this.rate = 4 * this.p.often / 60; // rolls per second (none at 0)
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
  // Blocks per sound, reused round robin. At most four are queued or playing at once (AHEAD /
  // BLOCK + the one playing), so six never reuse one still in use. Reusing buffers and
  // disconnecting finished sources keeps iCUE's audio from piling up nodes and memory.
  const POOL = 6;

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
        this.voices[kind] = { kind, gen: new GENERATORS[kind](this.sr), gain, volume: 0, until: 0, pool: [], next: 0 };
      }
      this.timer = null;
      this.events = [];  // the fire's crackles, pops and splits, with the time they are heard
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

    // Plays one event of a sound now (the sound lab uses this for the campfire).
    audition(kind, what) {
      const gen = this.voices[kind].gen;
      if (typeof gen.audition === "function") gen.audition(what);
    }

    // Events of a block that starts at `start` (context time), scaled by the sound's volume.
    keepEvents(v, start) {
      const loud = v.volume / 100;
      for (const e of v.gen.events) this.events.push({ time: start + e.at / this.sr, kind: e.kind, strength: e.strength * loud });
      v.gen.events.length = 0;
      if (this.events.length > 256) this.events.splice(0, this.events.length - 256);
    }

    // The events heard by now (in context time), oldest first. Ones more than 0.3 s late are
    // dropped, so a scene that was hidden does not get a burst of old ones.
    takeEvents(now) {
      const out = [];
      let keep = 0;
      for (const e of this.events) {
        if (e.time > now) this.events[keep++] = e;
        else if (e.time > now - 0.3) out.push(e);
      }
      this.events.length = keep;
      return out;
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
          if (v.pool.length < POOL) v.pool.push(this.actx.createBuffer(2, n, this.sr));
          const buffer = v.pool[v.next];
          v.next = (v.next + 1) % POOL;
          v.gen.render(buffer.getChannelData(0), buffer.getChannelData(1), n);
          if (v.gen.events && v.gen.events.length) this.keepEvents(v, v.until);
          const source = this.actx.createBufferSource();
          source.buffer = buffer;
          source.onended = () => source.disconnect();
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

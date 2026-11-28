// Measures a sound's profile (tone by octave, the crackles, how much the level moves) and
// prints it next to a target profile, so a generator can be tuned toward a reference.
// Usage: node tools/sound-lab/profile.mjs [kind] [target.json]   (--json prints this sound's profile only)
//   default: fire, tools/sound-lab/targets/fire-reference.json
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
// SOUNDS_JS can point at another copy of sounds.js, for comparing versions.
const { GENERATORS } = require(process.env.SOUNDS_JS || "../../widgets/ambient-window/scripts/sounds.js");

const kind = process.argv[2] || "fire";
const targetFile = (process.argv[3] && !process.argv[3].startsWith("--") ? process.argv[3] : null) || path.join(here, "targets", `${kind}-reference.json`);
const SR = 48000;
const SECONDS = 30;
const OCTAVES = [63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
        const a = i + k, b = a + len / 2;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
}

function spectrum(x, starts, size) {
  const win = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1)));
  const p = new Float64Array(size / 2);
  for (const s of starts) {
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let i = 0; i < size; i++) re[i] = (x[s + i] || 0) * win[i];
    fft(re, im);
    for (let k = 0; k < size / 2; k++) p[k] += re[k] * re[k] + im[k] * im[k];
  }
  return p;
}

// Octave levels in dB relative to the loudest octave.
function octaves(p, size) {
  const lv = OCTAVES.map((fc) => {
    let s = 0;
    for (let k = 1; k < size / 2; k++) { const f = k * SR / size; if (f >= fc / Math.SQRT2 && f < fc * Math.SQRT2) s += p[k]; }
    return 10 * Math.log10(s + 1e-30);
  });
  const max = Math.max(...lv);
  return lv.map((v) => Math.round((v - max) * 10) / 10);
}

function pct(arr, q) {
  const a = Array.from(arr).sort((x, y) => x - y);
  return a[Math.floor(q * (a.length - 1))];
}

// The same measurements as the analysis of the reference recording.
function profile(x) {
  const size = 4096, starts = [];
  for (let s = 0; s + size <= x.length; s += size / 2) starts.push(s);
  const overall = octaves(spectrum(x, starts, size), size);

  const w = SR / 20, lv = [];
  let total = 0, peak = 0;
  for (let s = 0; s + w <= x.length; s += w) {
    let e = 0; for (let i = s; i < s + w; i++) { e += x[i] * x[i]; peak = Math.max(peak, Math.abs(x[i])); }
    total += e; lv.push(10 * Math.log10(e / w + 1e-30));
  }
  const rms = 10 * Math.log10(total / (lv.length * w));

  const a = Math.exp(-2 * Math.PI * 1500 / SR);
  const hp = new Float64Array(x.length);
  let y = 0, prev = 0;
  for (let i = 0; i < x.length; i++) { y = a * (y + x[i] - prev); prev = x[i]; hp[i] = y; }
  const hop = SR / 400, win5 = SR / 200, env = [];
  for (let s = 0; s + win5 <= x.length; s += hop) { let e = 0; for (let i = s; i < s + win5; i++) e += hp[i] * hp[i]; env.push(e / win5); }
  const half = 50, base = new Float64Array(env.length);
  let run = 0;
  for (let j = 0; j < Math.min(env.length, half); j++) run += env[j];
  for (let i = 0; i < env.length; i++) {
    const lo = Math.max(0, i - half), hi = Math.min(env.length, i + half);
    let s = 0; for (let j = lo; j < hi; j++) s += env[j];
    base[i] = s / (hi - lo);
  }
  const onsets = [];
  for (let i = 1; i < env.length - 1; i++) {
    if (env[i] > base[i] * 4 && env[i] >= env[i - 1] && env[i] >= env[i + 1]) {
      if (!onsets.length || i - onsets[onsets.length - 1].i >= 2) onsets.push({ i, height: 10 * Math.log10(env[i] / base[i]), t: i * hop / SR });
    }
  }
  const gaps = onsets.slice(1).map((o, k) => (o.t - onsets[k].t) * 1000);
  const onsetSamples = onsets.map((o) => Math.round(o.t * SR));
  const tStarts = onsetSamples.map((o) => Math.max(0, o - 256));
  const bedStarts = [];
  for (let s = 0, k = 0; s + 1024 <= x.length; s += 512) {
    const c = s + 512;
    while (k < onsetSamples.length && onsetSamples[k] < c - SR * 0.04) k++;
    if (!(k < onsetSamples.length && Math.abs(onsetSamples[k] - c) < SR * 0.04)) bedStarts.push(s);
  }
  return {
    overall,
    crackles: octaves(spectrum(x, tStarts, 1024), 1024),
    bed: octaves(spectrum(x, bedStarts, 1024), 1024),
    crest: Math.round((20 * Math.log10(peak) - rms) * 10) / 10,
    levelSpread: Math.round((pct(lv, 0.9) - pct(lv, 0.1)) * 10) / 10,
    cracklesPerSecond: Math.round(onsets.length / (x.length / SR) * 10) / 10,
    heightMedian: Math.round(pct(onsets.map((o) => o.height), 0.5) * 10) / 10,
    gapMedian: Math.round(pct(gaps, 0.5)),
    gap90: Math.round(pct(gaps, 0.9)),
    clustered: Math.round(100 * gaps.filter((g) => g < 40).length / gaps.length)
  };
}

const gen = new GENERATORS[kind](SR);
const n = SR * SECONDS, L = new Float32Array(n), R = new Float32Array(n);
gen.render(L, R, n);
const mono = new Float32Array(n);
for (let i = 0; i < n; i++) mono[i] = (L[i] + R[i]) / 2;
const ours = profile(mono);
if (process.argv.includes("--json")) {
  // Prints only this sound's profile, to make a target from it.
  console.log(JSON.stringify(ours));
  process.exit(0);
}
const target = JSON.parse(fs.readFileSync(targetFile, "utf8"));

const row = (label, t, o) => console.log(label.padEnd(26) + String(t).padStart(8) + String(o).padStart(8) + (typeof t === "number" ? String(Math.round((o - t) * 10) / 10).padStart(8) : ""));
console.log(`${kind} vs ${path.basename(targetFile)}`.padEnd(26) + "  target    ours    diff");
for (const part of ["overall", "crackles", "bed"]) {
  OCTAVES.forEach((fc, i) => row(`${part} ${fc} Hz`, target[part][i], ours[part][i]));
}
for (const key of ["crest", "levelSpread", "cracklesPerSecond", "heightMedian", "gapMedian", "gap90", "clustered"]) {
  row(key, target[key], ours[key]);
}

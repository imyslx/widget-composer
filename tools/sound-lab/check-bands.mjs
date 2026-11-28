// Renders a sound offline and prints how its energy is spread over frequency bands.
// Usage: node tools/sound-lab/check-bands.mjs [kind] [seconds]   (default: fire 30)
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
// SOUNDS_JS can point at another copy of sounds.js, for comparing versions.
const { GENERATORS } = require(process.env.SOUNDS_JS || "../../widgets/ambient-window/scripts/sounds.js");

const kind = process.argv[2] || "fire";
const seconds = Number(process.argv[3]) || 30;
const SR = 48000;
const FRAME = 4096;

// Bands to report (Hz). The first three match the split used in the GPT analysis.
const SUMMARY = [[0, 200], [200, 2000], [2000, 24000]];
const DETAIL = [[0, 80], [80, 250], [250, 800], [800, 2500], [2500, 4000], [4000, 8000], [8000, 24000]];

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
        const xr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const xi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k + len / 2] = re[i + k] - xr; im[i + k + len / 2] = im[i + k] - xi;
        re[i + k] += xr; im[i + k] += xi;
      }
    }
  }
}

const gen = new GENERATORS[kind](SR);
const L = new Float32Array(FRAME), R = new Float32Array(FRAME);
const power = new Float64Array(FRAME / 2);
const window = Float64Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (FRAME - 1)));
const frames = Math.floor(seconds * SR / FRAME);
for (let f = 0; f < frames; f++) {
  gen.render(L, R, FRAME);
  const re = new Float64Array(FRAME), im = new Float64Array(FRAME);
  for (let i = 0; i < FRAME; i++) re[i] = (L[i] + R[i]) * 0.5 * window[i];
  fft(re, im);
  for (let k = 0; k < FRAME / 2; k++) power[k] += re[k] * re[k] + im[k] * im[k];
}

const total = power.reduce((a, b) => a + b, 0);
function share([lo, hi]) {
  let sum = 0;
  for (let k = 0; k < FRAME / 2; k++) {
    const f = k * SR / FRAME;
    if (f >= lo && f < hi) sum += power[k];
  }
  return (100 * sum / total).toFixed(1).padStart(5) + "%";
}
const label = ([lo, hi]) => `${lo >= 1000 ? lo / 1000 + "k" : lo}-${hi >= 1000 ? hi / 1000 + "k" : hi} Hz`.padEnd(14);

console.log(`${kind}, ${seconds} s, energy by band`);
for (const band of SUMMARY) console.log("  " + label(band) + share(band));
console.log("  ---");
for (const band of DETAIL) console.log("  " + label(band) + share(band));

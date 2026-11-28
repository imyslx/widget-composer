// Renders each ambient sound offline and prints its level, its peak and how long it takes,
// so the sounds can be balanced without listening. Usage: node tools/sound-lab/check-levels.mjs
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { KINDS, GENERATORS } = require("../../widgets/ambient-window/scripts/sounds.js");

const SR = 48000;
const SECONDS = 20;
const BLOCK = SR / 4;

function db(x) {
  return x > 0 ? (20 * Math.log10(x)).toFixed(1) : "-inf";
}

function measure(kind, params, setup) {
  const gen = new GENERATORS[kind](SR);
  if (params) gen.set(params);
  if (setup) setup(gen);
  const L = new Float32Array(BLOCK), R = new Float32Array(BLOCK);
  let sum = 0, peak = 0, bad = 0, count = 0;
  const t0 = performance.now();
  for (let done = 0; done < SR * SECONDS; done += BLOCK) {
    gen.render(L, R, BLOCK);
    for (let i = 0; i < BLOCK; i++) {
      const l = L[i], r = R[i];
      if (!Number.isFinite(l) || !Number.isFinite(r)) { bad++; continue; }
      sum += l * l + r * r;
      count += 2;
      peak = Math.max(peak, Math.abs(l), Math.abs(r));
    }
  }
  const ms = performance.now() - t0;
  return { rms: Math.sqrt(sum / count), peak, bad, msPerSecond: ms / SECONDS };
}

const cases = [];
for (const kind of KINDS) cases.push([kind, "default", null]);
cases.push(["rain", "density 1, wash 1", { density: 1, wash: 1 }]);
cases.push(["fire", "crackle 1, pops 1", { crackle: 1, pops: 1 }]);
cases.push(["wind", "strength 1, gust 1", { strength: 1, gust: 1 }]);
cases.push(["white", "tone 0", { tone: 0 }]);
cases.push(["white", "tone 1", { tone: 1 }]);

console.log("sound    case                  RMS dBFS  peak dBFS  NaN  ms per second of audio");
for (const [kind, label, params] of cases) {
  const r = measure(kind, params);
  console.log(`${kind.padEnd(8)} ${label.padEnd(21)} ${db(r.rms).padStart(8)}  ${db(r.peak).padStart(9)}  ${String(r.bad).padStart(3)}  ${r.msPerSecond.toFixed(1)}`);
}

// Thunder is mostly silent, so measure one roll.
const thunder = new GENERATORS.thunder(SR);
thunder.trigger();
const length = Math.ceil(thunder.event.length * SR);
const L = new Float32Array(length), R = new Float32Array(length);
thunder.render(L, R, length);
let sum = 0, peak = 0;
for (let i = 0; i < length; i++) { sum += L[i] * L[i] + R[i] * R[i]; peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); }
console.log(`thunder  one roll (${(length / SR).toFixed(1)} s)      ${db(Math.sqrt(sum / (2 * length))).padStart(8)}  ${db(peak).padStart(9)}`);

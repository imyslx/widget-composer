"use strict";

/* PC Status: six tiles, CPU / MEM / FANS over GPU / FPS / VRAM, from iCUE's sensors.
 *
 * Which sensor goes where is found from the sensors' type and kind (and, where those are not
 * enough, their device), so it needs no setup. The values come in as iCUE announces them; the
 * tiles are drawn once a second, with the last minute as a line behind each.
 *
 * Browser checks: ?bg=balanced (background style), ?backdrop=1 (something behind the glass).
 */

const HISTORY = 60;           // samples kept for the line behind each tile, one a second
const DRAW_MS = 1000;

const query = new URLSearchParams(window.location.search);
const BACKGROUND_STYLES = ["opaque", "balanced", "rich", "light"];

let sensors = [];             // as listed by PcSensors
let picked = {};              // role -> sensor id
const values = new Map();     // sensor id -> number
const history = { cpu: [], mem: [], fans: [], gpu: [], fps: [], vram: [] };

// ---- Which sensor is which ----

// "UtilizationCpuPackage", "cpu-package-load" and "CPU Package Load" all become "utilizationcpupackage" and so on
function flat(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function has(sensor, ...words) {
  const text = flat(sensor.type) + " " + flat(sensor.kind);
  return words.every(function (w) { return text.includes(w); });
}

function isLoad(s) { return has(s, "load") || has(s, "utilization"); }
function isTemp(s) { return has(s, "temperature"); }
function isPower(s) { return has(s, "power"); }
function isFan(s) { return has(s, "fan"); }
function onGpu(s) { return /nvidia|geforce|radeon|intel\(r\) arc|\barc\b|rtx|gtx/i.test(s.device) || has(s, "gpu"); }

const RULES = {
  cpuLoad: function (s) { return isLoad(s) && has(s, "cpu", "package"); },
  cpuTemp: function (s) { return isTemp(s) && has(s, "package") && !onGpu(s); },
  cpuPower: function (s) { return isPower(s) && has(s, "cpu", "package"); },
  memLoad: function (s) { return isLoad(s) && has(s, "memory") && !onGpu(s); },
  memFree: function (s) { return /available physical memory|利用可能な物理メモリ/i.test(s.name); },
  cpuFan: function (s) { return isFan(s) && has(s, "cpu"); },
  gpuLoad: function (s) { return isLoad(s) && has(s, "gpu") && !has(s, "memory"); },
  gpuTemp: function (s) { return isTemp(s) && has(s, "gpu"); },
  gpuPower: function (s) { return isPower(s) && has(s, "gpu"); },
  fps: function (s) { return has(s, "fps"); },
  vramUsed: function (s) { return onGpu(s) && /dedicated memory|専用メモリ/i.test(s.name); },
  vramLoad: function (s) { return onGpu(s) && isLoad(s) && has(s, "memory"); }
};

function pick(list) {
  const out = {};
  Object.keys(RULES).forEach(function (role) {
    const found = list.find(RULES[role]);
    if (found) out[role] = found.id;
  });
  // the other fans: on the board (not the GPU), not the CPU's
  out.caseFans = list.filter(function (s) { return isFan(s) && !onGpu(s) && !RULES.cpuFan(s); }).map(function (s) { return s.id; });
  return out;
}

function sensorById(id) {
  return sensors.find(function (s) { return s.id === id; });
}

function value(role) {
  const id = picked[role];
  if (id === undefined) return null;
  const v = values.get(id);
  return Number.isFinite(v) && v !== -1 ? v : null;
}

// ---- Words and numbers ----

function whole(v) {
  return v === null ? "--" : Math.round(v).toLocaleString("en-US");
}

function gb(megabytes) {
  return (megabytes / 1024).toFixed(1);
}

function joinParts(parts) {
  return parts.filter(Boolean).join("  ·  ");
}

// The CPU and GPU names in the header, shortened: "i7 14700 · RTX 5070 Ti"
function shortDevice(name) {
  return String(name || "")
    .replace(/\(R\)|\(TM\)|CPU|Processor/gi, "")
    .replace(/^\s*(Intel\s+Core|Intel|AMD|NVIDIA\s+GeForce|NVIDIA|GeForce)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

// ---- Drawing ----

function setText(id, text) {
  const el = document.getElementById(id);
  if (el.textContent !== text) el.textContent = text;
}

function tile(name, main, unit, sub, sample, scaleMax) {
  setText(name + "Main", main);
  setText(name + "Unit", main === "--" || main === "—" ? "" : unit);
  setText(name + "Sub", sub);
  const h = history[name];
  h.push(sample);
  if (h.length > HISTORY) h.shift();
  drawLine(name, h, scaleMax);
}

// The last minute as a line with a soft fill under it, in a 100 x 40 box stretched to the tile.
function drawLine(name, samples, scaleMax) {
  const line = document.getElementById(name + "Line");
  const area = document.getElementById(name + "Area");
  const known = samples.filter(function (v) { return v !== null; });
  if (!known.length) {
    line.setAttribute("points", "");
    area.setAttribute("points", "");
    return;
  }
  const top = Math.max(scaleMax, Math.max.apply(null, known)) || 1;
  const step = 100 / (HISTORY - 1);
  const start = HISTORY - samples.length;
  const points = [];
  samples.forEach(function (v, i) {
    if (v === null) return;
    points.push((start + i) * step + "," + (40 - (Math.min(v, top) / top) * 38).toFixed(2));
  });
  line.setAttribute("points", points.join(" "));
  const first = points[0].split(",")[0], last = points[points.length - 1].split(",")[0];
  area.setAttribute("points", first + ",40 " + points.join(" ") + " " + last + ",40");
}

function draw() {
  // CPU
  const cpuLoad = value("cpuLoad");
  tile("cpu", whole(cpuLoad), "%", joinParts([
    value("cpuTemp") !== null ? whole(value("cpuTemp")) + "°C" : "",
    value("cpuPower") !== null ? whole(value("cpuPower")) + " W" : ""
  ]), cpuLoad, 100);

  // Memory: in use, from the load and what is free
  const memLoad = value("memLoad");
  const memFree = value("memFree");
  let memSub = "";
  if (memLoad !== null && memFree !== null && memLoad < 100) {
    const total = memFree / (1 - memLoad / 100);
    memSub = gb(total - memFree) + " / " + gb(total) + " GB";
  }
  tile("mem", whole(memLoad), "%", memSub, memLoad, 100);

  // Fans: the CPU fan large, the others as a range
  const cpuFan = value("cpuFan");
  const others = (picked.caseFans || []).map(function (id) { return values.get(id); }).filter(function (v) { return Number.isFinite(v) && v > 0; });
  const fanSub = !others.length ? ""
    : others.length === 1 ? "case " + whole(others[0])
    : "case " + whole(Math.min.apply(null, others)) + "–" + whole(Math.max.apply(null, others));
  tile("fans", whole(cpuFan), "rpm", fanSub, cpuFan, 2000);

  // GPU
  const gpuLoad = value("gpuLoad");
  tile("gpu", whole(gpuLoad), "%", joinParts([
    value("gpuTemp") !== null ? whole(value("gpuTemp")) + "°C" : "",
    value("gpuPower") !== null ? whole(value("gpuPower")) + " W" : ""
  ]), gpuLoad, 100);

  // FPS: only while a game runs (iCUE gives -1 otherwise)
  const fps = value("fps");
  tile("fps", fps === null ? "—" : whole(fps), "", fps === null ? "not in a game" : (1000 / Math.max(fps, 1)).toFixed(1) + " ms", fps, 60);

  // Video memory
  const vramLoad = value("vramLoad");
  const vramUsed = value("vramUsed");
  tile("vram", whole(vramLoad), "%", vramUsed !== null ? gb(vramUsed) + " GB used" : "", vramLoad, 100);

  // the header: which CPU and GPU
  const cpu = sensorById(picked.cpuLoad) || sensorById(picked.cpuTemp);
  const gpu = sensorById(picked.gpuLoad) || sensorById(picked.gpuTemp);
  setText("devices", [cpu && shortDevice(cpu.device), gpu && shortDevice(gpu.device)].filter(Boolean).join("  ·  "));
  document.querySelector(".card").classList.toggle("is-waiting", !sensors.length);
}

// ---- Settings ----

function applyBackgroundStyle() {
  const setting = query.get("bg") || (typeof backgroundStyle !== "undefined" ? backgroundStyle : "");
  document.documentElement.dataset.bg = BACKGROUND_STYLES.includes(setting) ? setting : "opaque";
  if (query.has("backdrop")) document.documentElement.dataset.backdrop = "";
}

const icueHandlers = {
  onICUEInitialized: applyBackgroundStyle,
  onDataUpdated: applyBackgroundStyle
};
try {
  icueEvents = icueHandlers;
} catch (error) {
  window.icueEvents = icueHandlers;
}

applyBackgroundStyle();
PcSensors.start({
  onList: function (list) {
    sensors = list;
    picked = pick(list);
    list.forEach(function (s) {
      const v = parseFloat(s.value);
      if (Number.isFinite(v)) values.set(s.id, v);
    });
    draw();
  },
  onValue: function (id, v) {
    const n = parseFloat(v);
    if (Number.isFinite(n)) values.set(id, n);
  }
});
draw();
setInterval(draw, DRAW_MS);

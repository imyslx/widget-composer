"use strict";

/* PC Status: six tiles, CPU / MEMORY / FAN over GPU / FPS / VRAM.
 *
 * Most values come from iCUE's sensors (scripts/sensors.js). iCUE gives widgets a chosen set of
 * them, which on a PC like the one this was made on (checked on iCUE 5.54) is: the CPU's load and
 * temperatures, the board's fans and temperatures, the GPU's load, memory load, temperatures and
 * fans, and the frame rate. The memory in use is not among them, so that one comes from the
 * calendar companion on this PC (companions/calendar, GET /system).
 *
 * Which sensor goes where is found from the sensors' type, kind and device, so it needs no setup;
 * only the fan shown large can be chosen, as iCUE does not say which fan is the CPU's. The values
 * come in as iCUE announces them; the tiles are drawn once a second, with the last minute as a
 * line behind each.
 *
 * Browser checks: ?bg=balanced (background style), ?backdrop=1 (something behind the glass).
 */

const HISTORY = 60;           // samples kept for the line behind each tile, one a second
const DRAW_MS = 1000;
const MEMORY_URL = "http://127.0.0.1:47615/system";
const MEMORY_MS = 2000;

const query = new URLSearchParams(window.location.search);
const BACKGROUND_STYLES = ["opaque", "balanced", "rich", "light"];

let sensors = [];             // as listed by PcSensors
let picked = {};              // role -> sensor id (or ids)
const values = new Map();     // sensor id -> number
let memory = null;            // { total, free } in bytes, from the companion
let memoryProblem = false;    // the companion did not answer
const history = { cpu: [], mem: [], fans: [], gpu: [], fps: [], vram: [] };

// ---- Which sensor is which ----

function onGpu(s) {
  return /nvidia|geforce|radeon|\barc\b|rtx|gtx/i.test(s.device);
}

function byName(a, b) {
  return String(a.name).localeCompare(String(b.name), undefined, { numeric: true });
}

function chosenFan() {
  return typeof mainFan !== "undefined" && mainFan ? String(mainFan) : "";
}

function pick(list) {
  const of = function (test) { return list.filter(test).sort(byName); };
  const out = {};

  // the CPU: the device with a package temperature; its load and its cores
  const packageTemp = of(function (s) { return s.type === "temperature" && s.kind === "package" && !onGpu(s); })[0];
  const cpuDevice = packageTemp ? packageTemp.device : null;
  const cpuLoad = of(function (s) { return s.type === "load" && !onGpu(s) && (!cpuDevice || s.device === cpuDevice); })[0];
  out.cpuLoad = cpuLoad && cpuLoad.id;
  out.cpuTemp = packageTemp && packageTemp.id;
  out.cpuCores = of(function (s) { return s.type === "temperature" && s.kind === "core" && s.device === cpuDevice; }).map(function (s) { return s.id; });

  // the GPU: its load, the first of its temperatures, its memory load
  const gpuLoad = of(function (s) { return s.type === "load" && s.kind === "gpu-load"; })[0];
  const gpuDevice = gpuLoad ? gpuLoad.device : null;
  const gpuTemp = of(function (s) { return s.type === "temperature" && onGpu(s) && (!gpuDevice || s.device === gpuDevice); })[0];
  const vram = of(function (s) { return s.type === "load" && s.kind === "memory-load" && onGpu(s); })[0];
  out.gpuLoad = gpuLoad && gpuLoad.id;
  out.gpuTemp = gpuTemp && gpuTemp.id;
  out.vram = vram && vram.id;

  const fps = of(function (s) { return s.type === "fps"; })[0];
  out.fps = fps && fps.id;

  // the fans on the board: the chosen one (or the first) large, the rest as a range
  const boardFans = of(function (s) { return s.type === "fan" && !onGpu(s); });
  const chosen = list.find(function (s) { return s.id === chosenFan() && s.type === "fan"; });
  const main = chosen || boardFans[0];
  out.fan = main && main.id;
  out.otherFans = boardFans.filter(function (s) { return s !== main; }).map(function (s) { return s.id; });
  return out;
}

function sensorById(id) {
  return sensors.find(function (s) { return s.id === id; });
}

function valueOf(id) {
  if (id === undefined || id === null) return null;
  const v = values.get(id);
  return Number.isFinite(v) && v !== -1 ? v : null;
}

function value(role) {
  return valueOf(picked[role]);
}

// ---- Words and numbers ----

function whole(v) {
  return v === null ? "--" : Math.round(v).toLocaleString("en-US");
}

function joinParts(parts) {
  return parts.filter(Boolean).join("  ·  ");
}

// The CPU and GPU names in the bar, shortened: "i7 14700 · RTX 5070 Ti"
function shortDevice(name) {
  return String(name || "")
    .replace(/\(R\)|\(TM\)|CPU|Processor/gi, "")
    .replace(/^\s*(Intel\s+Core|Intel|AMD|NVIDIA\s+GeForce|NVIDIA|GeForce)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

// ---- The memory, from the companion ----

function readMemory() {
  fetch(MEMORY_URL, { cache: "no-store" })
    .then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    })
    .then(function (data) {
      memory = data && data.memory && data.memory.total > 0 ? data.memory : null;
      memoryProblem = !memory;
    })
    .catch(function () {
      memory = null;
      memoryProblem = true;
    });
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
  // CPU: the load, the package's temperature and the hottest core's
  const cores = (picked.cpuCores || []).map(valueOf).filter(function (v) { return v !== null; });
  const cpuLoad = value("cpuLoad");
  tile("cpu", whole(cpuLoad), "%", joinParts([
    value("cpuTemp") !== null ? whole(value("cpuTemp")) + "°C" : "",
    cores.length ? "max " + whole(Math.max.apply(null, cores)) + "°C" : ""
  ]), cpuLoad, 100);

  // Memory, from the companion
  let memLoad = null, memSub = memoryProblem ? "companion not running" : "";
  if (memory) {
    const used = memory.total - memory.free;
    memLoad = (used / memory.total) * 100;
    memSub = (used / 1073741824).toFixed(1) + " / " + (memory.total / 1073741824).toFixed(1) + " GB";
  }
  tile("mem", whole(memLoad), "%", memSub, memLoad, 100);

  // Fan: the chosen one large, the others as a range
  const fan = value("fan");
  const others = (picked.otherFans || []).map(valueOf).filter(function (v) { return v !== null && v > 0; });
  const fanSub = !others.length ? ""
    : others.length === 1 ? "others " + whole(others[0])
    : "others " + whole(Math.min.apply(null, others)) + "–" + whole(Math.max.apply(null, others));
  tile("fans", whole(fan), "rpm", fanSub, fan, 2000);

  // GPU
  const gpuLoad = value("gpuLoad");
  tile("gpu", whole(gpuLoad), "%", value("gpuTemp") !== null ? whole(value("gpuTemp")) + "°C" : "", gpuLoad, 100);

  // FPS: only while a game runs (iCUE gives -1 otherwise)
  const fps = value("fps");
  tile("fps", fps === null ? "—" : whole(fps), "", fps === null ? "not in a game" : (1000 / Math.max(fps, 1)).toFixed(1) + " ms", fps, 60);

  // Video memory in use
  const vram = value("vram");
  tile("vram", whole(vram), "%", vram !== null ? "in use" : "", vram, 100);

  // the bar: which CPU and GPU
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

function applySettings() {
  applyBackgroundStyle();
  if (sensors.length) picked = pick(sensors); // the chosen fan
}

const icueHandlers = {
  onICUEInitialized: applySettings,
  onDataUpdated: applySettings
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
readMemory();
setInterval(readMemory, MEMORY_MS);
draw();
setInterval(draw, DRAW_MS);

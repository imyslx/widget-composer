"use strict";

/* Ambient Window: the clock, the scene card, the mixer, and when the sound starts.
 *
 * The widget has no background of its own: it sits over whatever iCUE shows behind it (an image
 * or a video). Sound never starts by itself: iCUE (and the browser's autoplay rule) needs a tap
 * first, so the first tap anywhere starts the sound from the saved mix. The mixer opens from the
 * button at the bottom right and closes on its own after a while. The mix (volumes, master, mute,
 * preset) is saved in localStorage under the widget's uniqueId, as iCUE's docs describe.
 */

const { KINDS, Engine } = window.AmbientSound;
const { INITIAL_MIX } = window.AmbientPresets;

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const CHANNEL_NAMES = { rain: "RAIN", fire: "FIRE", white: "WHITE NOISE", wind: "WIND", thunder: "THUNDER" };
const SOUND_NAMES = { rain: "Rain", fire: "Fire", white: "White noise", wind: "Wind", thunder: "Thunder" };

// FOREST CAMP is the user's mix from the sound lab. The others are the first ideas from the
// project memo; they set only the volumes, the sounds' settings stay those of the initial mix.
const PRESETS = [
  { id: "forest-camp", name: "FOREST CAMP", volumes: INITIAL_MIX.volumes },
  { id: "rainy-tarp", name: "RAINY TARP", volumes: { rain: 60, fire: 40, white: 0, wind: 10, thunder: 5 } },
  { id: "rainy-study", name: "RAINY STUDY", volumes: { rain: 70, fire: 0, white: 15, wind: 0, thunder: 10 } },
  { id: "winter-cabin", name: "WINTER CABIN", volumes: { rain: 0, fire: 80, white: 0, wind: 30, thunder: 0 } },
  { id: "focus", name: "FOCUS", volumes: { rain: 20, fire: 0, white: 60, wind: 0, thunder: 0 } }
];

const MIXER_IDLE_MS = 12000;

const CARD_POSITIONS = ["top-right", "bottom-left", "hidden"];

// For checking in a browser: ?card=, ?sound=off, ?backdrop=1 (something behind the widget) and
// ?mixer=1.
const query = new URLSearchParams(location.search);

const $ = (id) => document.getElementById(id);

let mix = defaultMix();
let storeKey = "";
let engine = null;
let actx = null;
let mixerTimer = null;
const sliders = {};

// ---- iCUE values ----

function read(name) {
  try {
    return Function("return typeof " + name + " !== 'undefined' ? " + name + " : undefined")();
  } catch (e) {
    return undefined;
  }
}

// A switch setting (on when it is not set).
function flag(name) {
  const v = read(name);
  return v === undefined ? true : v === true || v === "true";
}

function settings() {
  const card = query.get("card") || read("sceneCardPosition");
  return {
    sound: query.get("sound") !== "off" && flag("ambientSound"),
    showClock: flag("showClock"),
    showDate: flag("showDate"),       // the month and day
    showWeekday: flag("showWeekday"),
    format12: read("timeFormat") === "12h",
    card: CARD_POSITIONS.includes(card) ? card : "top-right"
  };
}

// ---- the mix and where it is kept ----

function defaultMix() {
  return { master: INITIAL_MIX.master, volumes: Object.assign({}, INITIAL_MIX.volumes), muted: false, preset: "forest-camp" };
}

function keyNow() {
  return "ambientwindow:" + (read("uniqueId") || "default");
}

function loadMix() {
  storeKey = keyNow();
  mix = defaultMix();
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey) || "null");
    if (saved && saved.volumes) {
      for (const kind of KINDS) {
        if (Number.isFinite(saved.volumes[kind])) mix.volumes[kind] = saved.volumes[kind];
      }
      if (Number.isFinite(saved.master)) mix.master = saved.master;
      mix.muted = saved.muted === true;
      mix.preset = typeof saved.preset === "string" ? saved.preset : "";
    }
  } catch (e) {
    // storage may be unavailable; the initial mix is fine
  }
}

let saveTimer = null;
function saveMix() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(storeKey, JSON.stringify(mix)); } catch (e) {}
  }, 400);
}

// ---- sound ----

function startSound() {
  if (!settings().sound) return;
  if (engine) {
    if (actx.state === "suspended") actx.resume();
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  try {
    actx = new AC({ latencyHint: "playback" });
  } catch (e) {
    return;
  }
  engine = new Engine(actx);
  for (const kind of KINDS) engine.setParams(kind, INITIAL_MIX.params[kind]);
  applyMixToEngine();
  engine.start();
  actx.resume();
  $("hint").classList.add("gone");
}

function applyMixToEngine() {
  if (!engine) return;
  engine.setMasterVolume(mix.master);
  engine.setMuted(mix.muted);
  for (const kind of KINDS) engine.setVolume(kind, mix.volumes[kind]);
}

// ---- the scene card ----

function renderSceneCard() {
  const playing = KINDS.filter((k) => mix.volumes[k] > 0).sort((a, b) => mix.volumes[b] - mix.volumes[a]);
  $("sceneSounds").textContent = !settings().sound ? "Sound off" : mix.muted ? "Muted" : playing.length ? playing.map((k) => SOUND_NAMES[k]).join(" · ") : "Silent";
}

// ---- the mixer ----

function setFill(input) {
  input.style.setProperty("--fill", input.value + "%");
}

function channel(name, value, onInput, className) {
  const row = document.createElement("div");
  row.className = "channel" + (className ? " " + className : "");
  const label = document.createElement("span");
  label.className = "channel-name";
  label.textContent = name;
  const input = document.createElement("input");
  input.type = "range";
  input.min = "0";
  input.max = "100";
  input.step = "1";
  input.value = String(value);
  setFill(input);
  const out = document.createElement("span");
  out.className = "channel-value";
  out.textContent = String(value);
  input.addEventListener("input", () => {
    setFill(input);
    out.textContent = input.value;
    onInput(Number(input.value));
  });
  row.append(label, input, out);
  return { row, input, out };
}

function buildMixer() {
  const channels = $("channels");
  for (const kind of KINDS) {
    const c = channel(CHANNEL_NAMES[kind], mix.volumes[kind], (v) => {
      mix.volumes[kind] = v;
      mix.preset = "";
      if (engine) engine.setVolume(kind, v);
      renderPresets();
      renderSceneCard();
      saveMix();
    });
    sliders[kind] = c;
    channels.append(c.row);
  }
  const master = channel("MASTER", mix.master, (v) => {
    mix.master = v;
    if (engine) engine.setMasterVolume(v);
    saveMix();
  }, "master");
  sliders.master = master;
  channels.append(master.row);

  const presets = $("presets");
  for (const preset of PRESETS) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.textContent = preset.name;
    chip.dataset.preset = preset.id;
    chip.addEventListener("click", () => {
      Object.assign(mix.volumes, preset.volumes);
      mix.preset = preset.id;
      applyMixToEngine();
      renderMixer();
      renderSceneCard();
      saveMix();
    });
    presets.append(chip);
  }

  $("mute").addEventListener("click", () => {
    mix.muted = !mix.muted;
    if (engine) engine.setMuted(mix.muted);
    renderMixer();
    renderSceneCard();
    saveMix();
  });
  $("close").addEventListener("click", () => openMixer(false));
  $("mixerButton").addEventListener("click", () => openMixer($("mixer").hidden));
  // Any touch inside the mixer keeps it open a little longer.
  $("mixer").addEventListener("pointerdown", () => openMixer(true));
  $("mixer").addEventListener("input", () => openMixer(true));
}

function renderPresets() {
  for (const chip of $("presets").children) chip.classList.toggle("active", chip.dataset.preset === mix.preset);
}

function renderMixer() {
  for (const kind of KINDS) {
    const c = sliders[kind];
    c.input.value = String(mix.volumes[kind]);
    c.out.textContent = String(mix.volumes[kind]);
    setFill(c.input);
  }
  sliders.master.input.value = String(mix.master);
  sliders.master.out.textContent = String(mix.master);
  setFill(sliders.master.input);
  $("mute").classList.toggle("active", mix.muted);
  $("mute").textContent = mix.muted ? "MUTED" : "MUTE";
  $("mixer").classList.toggle("muted", mix.muted);
  renderPresets();
}

function openMixer(open) {
  clearTimeout(mixerTimer);
  $("mixer").hidden = !open;
  document.body.classList.toggle("mixing", open);
  if (open) mixerTimer = setTimeout(() => openMixer(false), MIXER_IDLE_MS);
}

// ---- the clock ----

function pad2(n) {
  return String(n).padStart(2, "0");
}

function renderClock() {
  const s = settings();
  $("clockBlock").hidden = !s.showClock;
  const now = new Date();
  const minutes = pad2(now.getMinutes());
  let hours = now.getHours();
  if (s.format12) {
    const ampm = hours >= 12 ? "PM" : "AM";
    hours = hours % 12 || 12;
    $("clock").innerHTML = `${hours}:${minutes}<span class="ampm">${ampm}</span>`;
  } else {
    $("clock").textContent = `${pad2(hours)}:${minutes}`;
  }
  const parts = [];
  if (s.showWeekday) parts.push(WEEKDAYS[now.getDay()]);
  if (s.showDate) parts.push(`${MONTHS[now.getMonth()]} ${now.getDate()}`);
  $("date").hidden = parts.length === 0;
  $("date").textContent = parts.join(" · ");
}

// ---- settings that change the page: the scene card's place and the sound on or off ----

function applySettings() {
  const s = settings();
  const html = document.documentElement;
  html.dataset.card = s.card;
  html.dataset.sound = s.sound ? "on" : "off";
  if (!s.sound) {
    // Ambient Sound turned off: close the mixer and stop what is playing.
    openMixer(false);
    if (actx && actx.state === "running") actx.suspend();
  } else if (actx && actx.state === "suspended") {
    actx.resume();
  }
  renderSceneCard();
}

// ---- iCUE events ----

function onIcueInitialized() {
  // uniqueId may only be known now; load the mix kept for this widget.
  if (keyNow() !== storeKey) {
    loadMix();
    applyMixToEngine();
    renderMixer();
    renderSceneCard();
  }
  applySettings();
  renderClock();
}

function onIcueDataUpdated() {
  applySettings();
  renderClock();
}

// iCUE provides an `icueEvents` binding that is not a window property, so assign to the
// name itself. Outside iCUE the name does not exist and strict mode throws; fall back to window.
const icueHandlers = { onICUEInitialized: onIcueInitialized, onDataUpdated: onIcueDataUpdated };
try {
  icueEvents = icueHandlers;
} catch (e) {
  window.icueEvents = icueHandlers;
}

// ---- start ----

if (query.get("backdrop") === "1") document.documentElement.dataset.backdrop = "1";
applySettings();
loadMix();
buildMixer();
renderMixer();
renderSceneCard();
renderClock();
setInterval(renderClock, 1000);

document.addEventListener("pointerdown", (e) => {
  startSound();
  // A tap anywhere else closes the mixer.
  if (!$("mixer").hidden && !e.target.closest("#mixer") && !e.target.closest("#mixerButton")) openMixer(false);
}, true);

if (query.get("mixer") === "1") openMixer(true);

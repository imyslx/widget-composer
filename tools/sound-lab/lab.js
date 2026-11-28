"use strict";

// The sound lab: plays the ambient sounds from widgets/ambient-window/scripts/sounds.js
// and lets you tune them by ear.

const { KINDS, GENERATORS, Engine } = window.AmbientSound;

const NAMES = { rain: "雨", fire: "焚き火", white: "ホワイトノイズ", wind: "風", thunder: "遠雷" };

// Labels for each generator setting (all settings run 0..1, shown as 0..100).
const PARAM_LABELS = {
  rain: { density: "雨粒の多さ", wash: "ザーッという音", plink: "「ポチャン」の割合", brightness: "明るさ" },
  fire: { roar: "ゴーッという音", puff: "ボッボッという揺らぎ", hiss: "シューッ・シャーッという音", crackle: "パチパチ", tone: "パチパチの明るさ", pops: "爆ぜる音・割れる音", fizz: "チリチリ" },
  white: { tone: "音色（明るい ⇔ やわらかい）" },
  wind: { strength: "強さ", gust: "突風" },
  thunder: { often: "頻度", distance: "遠さ" }
};

// The widget's initial mix (presets.js) sets every slider. The others are the presets from the
// project memo (first ideas, to be tuned by ear) and set only the volumes.
const PRESETS = [
  { name: "初期ミックス", mix: window.AmbientPresets.INITIAL_MIX },
  { name: "森のキャンプ", volumes: { rain: 0, fire: 70, white: 0, wind: 20, thunder: 0 } },
  { name: "雨の日のタープ", volumes: { rain: 60, fire: 40, white: 0, wind: 10, thunder: 5 } },
  { name: "雨の夜の書斎", volumes: { rain: 70, fire: 0, white: 15, wind: 0, thunder: 10 } },
  { name: "冬の山小屋", volumes: { rain: 0, fire: 80, white: 0, wind: 30, thunder: 0 } },
  { name: "集中モード", volumes: { rain: 20, fire: 0, white: 60, wind: 0, thunder: 0 } }
];

const state = {
  master: 80,
  muted: false,
  volumes: { rain: 0, fire: 0, white: 0, wind: 0, thunder: 0 },
  params: {}
};
for (const kind of KINDS) {
  state.params[kind] = Object.assign({}, new GENERATORS[kind](48000).p);
}

let engine = null;
const volumeInputs = {};
const paramInputs = {};

function $(id) {
  return document.getElementById(id);
}

function slider(value, onInput) {
  const input = document.createElement("input");
  input.type = "range";
  input.min = "0";
  input.max = "100";
  input.value = String(value);
  const output = document.createElement("output");
  output.textContent = String(value);
  input.addEventListener("input", () => {
    output.textContent = input.value;
    onInput(Number(input.value));
  });
  return { input, output };
}

function row(label, control, className) {
  const div = document.createElement("div");
  div.className = "row" + (className ? " " + className : "");
  const span = document.createElement("span");
  span.textContent = label;
  div.append(span, control.input, control.output);
  return div;
}

function setVolume(kind, value) {
  state.volumes[kind] = value;
  if (engine) engine.setVolume(kind, value);
  showJson();
}

function setParam(kind, name, value) {
  state.params[kind][name] = value;
  if (engine) engine.setParams(kind, { [name]: value });
  showJson();
}

function buildVoices() {
  const container = $("voices");
  for (const kind of KINDS) {
    const card = document.createElement("div");
    card.className = "voice";
    const title = document.createElement("h2");
    title.textContent = NAMES[kind];
    if (kind === "thunder") {
      const now = document.createElement("button");
      now.type = "button";
      now.textContent = "いま鳴らす";
      now.addEventListener("click", () => {
        if (engine) engine.thunderNow();
      });
      title.append(now);
    }
    card.append(title);

    // The campfire's events one at a time, to tell which one sounds off.
    if (kind === "fire") {
      const events = document.createElement("div");
      events.className = "events";
      for (const [what, label] of [["crackle", "パチパチ1粒"], ["pop", "爆ぜる音"], ["split", "割れる音"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.addEventListener("click", () => {
          if (engine) engine.audition("fire", what);
        });
        events.append(button);
      }
      card.append(events);
    }

    const volume = slider(state.volumes[kind], (v) => setVolume(kind, v));
    volumeInputs[kind] = volume;
    card.append(row("音量", volume, "volume"));

    paramInputs[kind] = {};
    for (const [name, label] of Object.entries(PARAM_LABELS[kind])) {
      const value = Math.round(state.params[kind][name] * 100);
      const control = slider(value, (v) => setParam(kind, name, v / 100));
      paramInputs[kind][name] = control;
      card.append(row(label, control));
    }
    container.append(card);
  }
}

function setSlider(control, value) {
  control.input.value = String(value);
  control.output.textContent = String(value);
}

function applyVolumes(volumes) {
  for (const kind of KINDS) {
    setSlider(volumeInputs[kind], volumes[kind]);
    setVolume(kind, volumes[kind]);
  }
}

// Sets the master volume, every volume and every sound setting from a mix.
function applyMix(mix) {
  state.master = mix.master;
  $("master").value = String(mix.master);
  $("masterValue").textContent = String(mix.master);
  if (engine) engine.setMasterVolume(mix.master);
  applyVolumes(mix.volumes);
  for (const kind of KINDS) {
    for (const [name, value] of Object.entries(mix.params[kind] || {})) {
      if (paramInputs[kind][name]) setSlider(paramInputs[kind][name], Math.round(value * 100));
      setParam(kind, name, value);
    }
  }
}

function buildPresets() {
  const container = $("presets");
  for (const preset of PRESETS) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = preset.name;
    button.addEventListener("click", () => {
      if (preset.mix) applyMix(preset.mix);
      else applyVolumes(preset.volumes);
      for (const b of container.children) b.classList.toggle("active", b === button);
    });
    container.append(button);
  }
}

function showJson() {
  const rounded = {};
  for (const kind of KINDS) {
    rounded[kind] = {};
    for (const [name, value] of Object.entries(state.params[kind])) rounded[kind][name] = Math.round(value * 100) / 100;
  }
  $("json").value = JSON.stringify({ master: state.master, volumes: state.volumes, params: rounded }, null, 2);
}

function start() {
  const AC = window.AudioContext || window.webkitAudioContext;
  const actx = new AC({ latencyHint: "playback" });
  engine = new Engine(actx);
  engine.setMasterVolume(state.master);
  for (const kind of KINDS) {
    engine.setParams(kind, state.params[kind]);
    engine.setVolume(kind, state.volumes[kind]);
  }
  engine.start();
  actx.resume();
  $("start").disabled = true;
  $("start").textContent = "再生中";
  $("mute").disabled = false;
  setInterval(() => {
    $("load").textContent = engine.renderMs ? `計算の重さ: 0.25 秒ぶんの音 1 つあたり ${engine.renderMs.toFixed(1)} ms` : "";
  }, 1000);
}

$("start").addEventListener("click", start);

$("mute").addEventListener("click", () => {
  state.muted = !state.muted;
  engine.setMuted(state.muted);
  $("mute").textContent = state.muted ? "ミュート解除" : "ミュート";
  $("mute").classList.toggle("active", state.muted);
});

$("master").addEventListener("input", () => {
  state.master = Number($("master").value);
  $("masterValue").textContent = $("master").value;
  if (engine) engine.setMasterVolume(state.master);
  showJson();
});

$("copy").addEventListener("click", () => {
  const text = $("json").value;
  const done = () => { $("copied").textContent = "コピーしました"; };
  if (navigator.clipboard) {
    navigator.clipboard.writeText(text).then(done, () => { $("json").select(); document.execCommand("copy"); done(); });
  } else {
    $("json").select();
    document.execCommand("copy");
    done();
  }
});

buildVoices();
buildPresets();
// Open at the widget's initial mix.
applyMix(window.AmbientPresets.INITIAL_MIX);
$("presets").children[0].classList.add("active");
showJson();

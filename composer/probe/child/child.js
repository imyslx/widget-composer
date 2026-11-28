// Composer Probe: a child page. The same script runs in the "src" iframe and the "srcdoc" iframe.
// It reports to the parent with postMessage, which works even when the parent cannot reach in.
// Not strict on purpose: icueEvents is assigned to a bare name, like the bundled widgets do.

var probeMode = window.name || "unknown";
var probeInits = 0;
var probeUpdates = 0;
var probeTaps = 0;
var probeAudio = null;

function probeReport(key, value, state) {
  try {
    parent.postMessage({ probe: probeMode, key: key, value: String(value), state: state || "" }, "*");
  } catch (e) {}
}

function probeRead(name) {
  try {
    return Function("return typeof " + name + " !== 'undefined' ? " + name + " : undefined")();
  } catch (e) {
    return undefined;
  }
}

function probeEvents() {
  var text = probeRead("probeText");
  probeReport("events",
    "init=" + probeInits + " upd=" + probeUpdates + " probeText=" + (text === undefined ? "undefined" : JSON.stringify(text)),
    probeInits + probeUpdates > 0 ? "ok" : "");
}

// 1: what iCUE put into this page by itself, before the parent relays anything.
probeReport("injected",
  "iCUE=" + typeof probeRead("iCUE") +
  " probeText=" + typeof probeRead("probeText") +
  " uniqueId=" + typeof probeRead("uniqueId") +
  " origin=" + self.origin);

// 2: the script got here, so it loaded (for srcdoc this means the base URL worked).
probeReport("loaded", "OK（" + location.href.slice(0, 40) + "…）", "ok");

// 2: handlers the parent (or iCUE) can call.
icueEvents = {
  onICUEInitialized: function () { probeInits++; probeEvents(); },
  onDataUpdated: function () { probeUpdates++; probeEvents(); }
};
probeEvents();

// 5: localStorage.
try {
  localStorage.setItem("composer-probe:" + probeMode, String(Date.now()));
  var stored = localStorage.getItem("composer-probe:" + probeMode);
  probeReport("storage", stored ? "OK" : "NG（読めない）", stored ? "ok" : "ng");
} catch (e) {
  probeReport("storage", "NG " + e.name, "ng");
}

if (probeMode === "src") {
  // 4: network from inside the iframe.
  fetch("https://api.open-meteo.com/v1/forecast?latitude=35.69&longitude=139.69&current=temperature_2m")
    .then(function (response) { probeReport("net", "HTTP " + response.status, response.ok ? "ok" : "ng"); })
    .catch(function (e) { probeReport("net", "NG " + e.name + ": " + e.message, "ng"); });

  // 6 and 3: taps reach this page, and a tap may start sound.
  probeReport("taps", 0);
  document.addEventListener("pointerdown", function () {
    probeTaps++;
    document.getElementById("taps").textContent = "タップ " + probeTaps + " 回";
    probeReport("taps", probeTaps, "ok");
    probeTone();
  });
  probeReport("audio", "まだタップしていない");
}

// A short, quiet beep.
function probeTone() {
  try {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) {
      probeReport("audio", "NG AudioContext が無い", "ng");
      return;
    }
    if (!probeAudio) probeAudio = new AC();
    probeAudio.resume().then(function () {
      var t = probeAudio.currentTime;
      var osc = probeAudio.createOscillator();
      var gain = probeAudio.createGain();
      osc.frequency.value = 660;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.08, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      osc.connect(gain);
      gain.connect(probeAudio.destination);
      osc.start(t);
      osc.stop(t + 0.3);
      probeReport("audio", "state=" + probeAudio.state + "（ピッと鳴れば OK）", probeAudio.state === "running" ? "ok" : "ng");
    }, function (e) {
      probeReport("audio", "NG resume: " + e, "ng");
    });
  } catch (e) {
    probeReport("audio", "NG " + e.name + ": " + e.message, "ng");
  }
}

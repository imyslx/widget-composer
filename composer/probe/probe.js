// Composer Probe: the parent page.
// Not strict on purpose: icueEvents is assigned to the name iCUE provides, like the bundled widgets do.

var ROWS = [
  ["p.events", "0 親: iCUE からの通知"],
  ["p.props", "0 親: 設定値 probeText / probeChoice"],
  ["p.env", "0 親: iCUE / uniqueId / origin"],
  ["src.injected", "1 子(src): iCUE が入れた変数"],
  ["srcdoc.injected", "1 子(srcdoc): iCUE が入れた変数"],
  ["p.access.src", "2 親から子(src)の中を触れるか"],
  ["p.access.srcdoc", "2 親から子(srcdoc)の中を触れるか"],
  ["srcdoc.loaded", "2 子(srcdoc): base 経由で script を読めたか"],
  ["p.fetch", "2 親: 自分のフォルダのファイルを fetch"],
  ["p.relay.src", "2 親から子(src)へ中継"],
  ["p.relay.srcdoc", "2 親から子(srcdoc)へ中継"],
  ["src.events", "2 子(src): 届いた通知と probeText"],
  ["srcdoc.events", "2 子(srcdoc): 届いた通知と probeText"],
  ["src.audio", "3 子(src): タップ後の音"],
  ["src.net", "4 子(src): open-meteo への通信"],
  ["src.storage", "5 子(src): localStorage"],
  ["srcdoc.storage", "5 子(srcdoc): localStorage"],
  ["src.taps", "6 子(src): タップ回数（前面越しを含む）"],
  ["p.taps", "6 親: タップ回数"]
];

var values = {};
var parentInits = 0;
var parentUpdates = 0;
var parentTaps = 0;

function setRow(key, value, state) {
  values[key] = { value: String(value), state: state || "" };
  render();
}

function render() {
  var table = document.getElementById("results");
  var html = "";
  for (var i = 0; i < ROWS.length; i++) {
    var key = ROWS[i][0];
    var v = values[key] || { value: "…", state: "" };
    html += "<tr><td>" + escapeHtml(ROWS[i][1]) + "</td><td class=\"" + v.state + "\">" + escapeHtml(v.value) + "</td></tr>";
  }
  table.innerHTML = html;
}

function escapeHtml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function read(name) {
  try {
    return Function("return typeof " + name + " !== 'undefined' ? " + name + " : undefined")();
  } catch (e) {
    return undefined;
  }
}

function describe(value) {
  return value === undefined ? "undefined" : JSON.stringify(value);
}

// ---- 0: what the parent receives ----

function showParent() {
  setRow("p.events", "init=" + parentInits + " upd=" + parentUpdates, parentInits + parentUpdates > 0 ? "ok" : "");
  setRow("p.props", "probeText=" + describe(read("probeText")) + " probeChoice=" + describe(read("probeChoice")));
  var id = read("uniqueId");
  setRow("p.env",
    "iCUE=" + typeof read("iCUE") +
    " uniqueId=" + (id ? String(id).slice(0, 9) + "…" : "undefined") +
    " origin=" + self.origin + " (" + location.protocol + ")");
}

// ---- 2: can the parent reach into the children, and relay iCUE data ----

function relay(frame, key) {
  try {
    var w = frame.contentWindow;
    w.probeText = read("probeText");
    w.iCUE = read("iCUE");
    w.uniqueId = read("uniqueId");
    var handlers = w.icueEvents;
    if (handlers && typeof handlers.onDataUpdated === "function") {
      handlers.onDataUpdated();
      setRow(key, "OK（値を入れて onDataUpdated を呼んだ）", "ok");
    } else {
      setRow(key, "値は入れたが、子の icueEvents が見つからない", "ng");
    }
  } catch (e) {
    setRow(key, "NG " + e.name, "ng");
  }
}

function checkAccess(frame, key) {
  try {
    var title = frame.contentWindow.document.title;
    setRow(key, "OK（document を読めた: " + describe(title) + "）", "ok");
    return true;
  } catch (e) {
    setRow(key, "NG " + e.name, "ng");
    return false;
  }
}

var childSrc = document.getElementById("childSrc");
var childSrcdoc = document.getElementById("childSrcdoc");
var front = document.getElementById("front");

childSrc.addEventListener("load", function () {
  if (checkAccess(childSrc, "p.access.src")) {
    relay(childSrc, "p.relay.src");
  }
});

childSrcdoc.addEventListener("load", function () {
  if (checkAccess(childSrcdoc, "p.access.srcdoc")) {
    relay(childSrcdoc, "p.relay.srcdoc");
  }
});

var childBase = new URL("child/", location.href).href;
childSrcdoc.srcdoc =
  "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><base href=\"" + childBase + "\"></head>" +
  "<body><script src=\"child.js\"></" + "script></body></html>";

front.srcdoc =
  "<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head>" +
  "<body style=\"margin:0;height:100vh;display:grid;place-items:center;background:transparent;" +
  "color:#fff;font:600 3vmin 'Segoe UI','Yu Gothic UI',sans-serif;text-shadow:0 1px 4px #000\">" +
  "<div>前面（タップは素通り）<br>ここの縞がぼけていれば OK</div></body></html>";

fetch("child/index.html")
  .then(function (response) { return response.text(); })
  .then(function (text) { setRow("p.fetch", "OK（" + text.length + " 文字）", "ok"); })
  .catch(function (e) { setRow("p.fetch", "NG " + e.name + ": " + e.message, "ng"); });

// ---- reports from the children ----

window.addEventListener("message", function (event) {
  var data = event.data;
  if (!data || typeof data.probe !== "string") return;
  setRow(data.probe + "." + data.key, data.value, data.state);
});

document.addEventListener("pointerdown", function () {
  parentTaps++;
  setRow("p.taps", parentTaps);
});

// ---- iCUE ----

function onIcueInitialized() {
  parentInits++;
  showParent();
  relay(childSrc, "p.relay.src");
  relay(childSrcdoc, "p.relay.srcdoc");
}

function onIcueDataUpdated() {
  parentUpdates++;
  showParent();
  relay(childSrc, "p.relay.src");
  relay(childSrcdoc, "p.relay.srcdoc");
}

icueEvents = {
  onICUEInitialized: onIcueInitialized,
  onDataUpdated: onIcueDataUpdated
};

render();
showParent();
setRow("p.taps", 0);

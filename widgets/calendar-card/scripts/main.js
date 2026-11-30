"use strict";

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const MAX_DAYS_SHOWN = 7;

// Narrow slots (M and the vertical ones) show 5 days. Keep this query in sync with main.css.
const narrowSlot = window.matchMedia("(max-aspect-ratio: 2 / 1)");

function daysShown() {
  return narrowSlot.matches ? 5 : MAX_DAYS_SHOWN;
}

const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const PLACE_URL = "https://geocoding-api.open-meteo.com/v1/get";
const REFRESH_MS = 30 * 60 * 1000;
const RETRY_MS = 2 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15 * 1000;

const DAY_ICON_STROKE = 1.6;
const NOW_ICON_STROKE = 1.15; // drawn 1.75x larger, so the line is 2 px like the design

// Query parameters are for checking in a browser only. iCUE opens the widget without a query.
//   ?date=2026-12-31        show another date
//   ?lat=35.69&lon=139.69   use this point instead of the Location setting
//   ?unit=fahrenheit        use this unit instead of the Temperature Units setting
//   ?bg=balanced            use this background style instead of the Background Style setting
//   ?backdrop=1             draw a sample backdrop behind the card to check the glass styles
//   ?cal=<iCal link>        read this calendar for the next event (can be given more than once)
//   ?alert=5                chime 5 minutes before the next event (off, 0, 1, 3, 5, 10 or 15)
//   ?highlight=edge         how the card stands out from the chime on (none, flash, edge, takeover)
const query = new URLSearchParams(window.location.search);

const BACKGROUND_STYLES = ["opaque", "balanced", "rich", "light"];

let renderedDateKey = "";
let settings = { locationId: "", unit: "" };
let place = null;    // { latitude, longitude }
let weather = null;  // { now: { temp, code }, days: Map<dateKey, { code, max, min }> }
let refreshTimer = null;
let requestSeq = 0;

// The next event comes from the calendar companion (companions/calendar in the repository), a
// small program on this PC: iCUE's widgets cannot read iCal links themselves (no CORS).
const COMPANION_URL = "http://127.0.0.1:47615/events";
const NEXT_REFRESH_MS = 5 * 60 * 1000;
const NEXT_RETRY_MS = 60 * 1000;
let nextSettings = { show: false, links: [] };
let nextData = null;          // { events, errors } from the companion
let nextProblem = "";         // a note to show instead of an event
let nextTimer = null;
let nextSeq = 0;

// The chime before the next event: a short two-note "pi-ron", made with Web Audio (no sound files).
const ALERT_CHOICES = ["off", "0", "1", "3", "5", "10", "15"];
let alertMinutes = null;      // minutes before the event; null when the chime is off
let alertTimer = null;
let alertedStart = "";        // the start (ISO) of the event the chime was played for
let icueReady = false;        // settings changed after this are the user's choice: play a sample
let audio = null;

// How the card stands out from the chime until the event starts ("Alert Highlight"). It moves only
// for a few seconds with the chime; then it stays still, as a page that changes every frame costs
// iCUE a lot of CPU.
const HIGHLIGHT_STYLES = ["none", "flash", "edge", "takeover"];
const BURST_MS = 5000;        // how long the moving part may take
const PREVIEW_MS = 6000;      // how long a chosen highlight is shown as a sample
let highlightStyle = "flash";
let previewUntil = 0;
let burstTimer = null;

// ---- Dates ----

function getToday() {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(query.get("date") || "");
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0);
  }
  return new Date();
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

// Same form as Open-Meteo daily.time, e.g. "2026-11-28".
function dateKey(date) {
  return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate());
}

// ---- Settings from iCUE ----

function readSettings() {
  const lat = query.get("lat");
  const lon = query.get("lon");
  const locationId = lat && lon
    ? "point:" + lat + "," + lon
    : typeof weatherLocation !== "undefined" && weatherLocation !== null ? String(weatherLocation) : "";
  const unitSetting = query.get("unit") || (typeof temperatureUnit !== "undefined" ? temperatureUnit : "");
  return {
    locationId: locationId,
    unit: unitSetting === "fahrenheit" ? "fahrenheit" : "celsius"
  };
}

function applyBackgroundStyle() {
  const setting = query.get("bg") || (typeof backgroundStyle !== "undefined" ? backgroundStyle : "");
  const style = BACKGROUND_STYLES.includes(setting) ? setting : "opaque";
  document.documentElement.dataset.bg = style;
  if (query.has("backdrop")) {
    document.documentElement.dataset.backdrop = "";
  }}

function hasLocation(locationId) {
  return locationId !== "" && locationId !== "0";
}

// ---- Weather data ----

function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, REQUEST_TIMEOUT_MS);
  return fetch(url, { signal: controller.signal })
    .then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    })
    .finally(function () { clearTimeout(timer); });
}

function resolvePlace(locationId) {
  if (locationId.startsWith("point:")) {
    const [lat, lon] = locationId.slice("point:".length).split(",").map(Number);
    return Promise.resolve({ latitude: lat, longitude: lon });
  }
  return fetchJson(PLACE_URL + "?id=" + encodeURIComponent(locationId)).then(function (data) {
    if (!data || !Number.isFinite(data.latitude) || !Number.isFinite(data.longitude)) {
      throw new Error("Unknown location");
    }
    return { latitude: data.latitude, longitude: data.longitude };
  });
}

function fetchForecast(point, unit) {
  const params = new URLSearchParams({
    latitude: String(point.latitude),
    longitude: String(point.longitude),
    current: "temperature_2m,weather_code",
    daily: "weather_code,temperature_2m_max,temperature_2m_min",
    timezone: "auto",
    // One extra day in case the place is behind this PC's date.
    forecast_days: String(MAX_DAYS_SHOWN + 1),
    temperature_unit: unit
  });
  return fetchJson(FORECAST_URL + "?" + params.toString()).then(function (data) {
    const current = data.current || {};
    const daily = data.daily || {};
    const days = new Map();
    (daily.time || []).forEach(function (key, i) {
      days.set(key, {
        code: daily.weather_code[i],
        max: daily.temperature_2m_max[i],
        min: daily.temperature_2m_min[i]
      });
    });
    return { now: { temp: current.temperature_2m, code: current.weather_code }, days: days };
  });
}

function scheduleRefresh(delayMs) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refreshWeather, delayMs);
}

function refreshWeather() {
  if (!hasLocation(settings.locationId)) {
    clearTimeout(refreshTimer);
    return;
  }
  const seq = ++requestSeq;
  const target = settings;
  const placeReady = place ? Promise.resolve(place) : resolvePlace(target.locationId);
  placeReady
    .then(function (point) {
      if (seq !== requestSeq) return null;
      place = point;
      return fetchForecast(point, target.unit);
    })
    .then(function (result) {
      if (!result || seq !== requestSeq) return;
      weather = result;
      renderWeather();
      scheduleRefresh(REFRESH_MS);
    })
    .catch(function (error) {
      if (seq !== requestSeq) return;
      // Offline, blocked by the user, or the service failed: keep what is on screen.
      console.warn("Weather update failed:", error);
      scheduleRefresh(weather ? REFRESH_MS : RETRY_MS);
    });
}

function applySettings() {
  const next = readSettings();
  if (next.locationId === settings.locationId && next.unit === settings.unit) {
    return;
  }
  if (next.locationId !== settings.locationId) {
    place = null;
  }
  settings = next;
  weather = null;
  renderWeather();
  refreshWeather();
}

// ---- The next event ----

function readNextSettings() {
  const fromQuery = query.getAll("cal");
  const text = fromQuery.length ? fromQuery.join(" ") : typeof calendarLinks !== "undefined" && calendarLinks !== null ? String(calendarLinks) : "";
  const links = text.split(/[\s,]+/).filter(function (s) { return /^https?:\/\//i.test(s); });
  const show = typeof showNext === "undefined" ? true : showNext === true || showNext === "true";
  return { show: show && links.length > 0, links: links };
}

function scheduleNext(delayMs) {
  clearTimeout(nextTimer);
  nextTimer = setTimeout(refreshNext, delayMs);
}

function refreshNext() {
  if (!nextSettings.show) {
    clearTimeout(nextTimer);
    return;
  }
  const seq = ++nextSeq;
  const url = COMPANION_URL + "?hours=48&" + nextSettings.links.map(function (l) { return "cal=" + encodeURIComponent(l); }).join("&");
  fetchJson(url)
    .then(function (data) {
      if (seq !== nextSeq) return;
      nextData = data;
      nextProblem = data.errors && data.errors.length === nextSettings.links.length && !data.events.length
        ? "Could not read the calendar: " + data.errors[0].error
        : "";
      renderNext();
      scheduleNext(NEXT_REFRESH_MS);
    })
    .catch(function () {
      if (seq !== nextSeq) return;
      nextData = null;
      nextProblem = "Calendar companion is not running";
      renderNext();
      scheduleNext(NEXT_RETRY_MS);
    });
}

function applyNextSettings() {
  const next = readNextSettings();
  if (next.show === nextSettings.show && next.links.join(" ") === nextSettings.links.join(" ")) return;
  nextSettings = next;
  nextData = null;
  nextProblem = "";
  renderNext();
  refreshNext();
}

function timeText(date) {
  return pad2(date.getHours()) + ":" + pad2(date.getMinutes());
}

function untilText(ms) {
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 1) return "now";
  if (minutes < 60) return "in " + minutes + " min";
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return "in " + h + " h" + (m ? " " + m + " min" : "");
}

// The first timed event that has not started yet, today or (if none is left today) tomorrow.
function pickNext(events, now) {
  const today = dateKey(now);
  const tomorrow = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12));
  const upcoming = events
    .filter(function (e) { return !e.allDay; })
    .map(function (e) { return Object.assign({}, e, { startDate: new Date(e.start) }); })
    .filter(function (e) { return e.startDate > now; })
    .sort(function (a, b) { return a.startDate - b.startDate; });
  const first = upcoming[0];
  if (!first) return null;
  const day = dateKey(first.startDate);
  if (day === today) return { event: first, tomorrow: false };
  if (day === tomorrow) return { event: first, tomorrow: true };
  return null;
}

// ---- The chime before the next event ----

function readAlertMinutes() {
  const setting = query.get("alert") || (typeof alertBefore !== "undefined" && alertBefore !== null ? String(alertBefore) : "off");
  return ALERT_CHOICES.includes(setting) && setting !== "off" ? Number(setting) : null;
}

function audioContext() {
  if (!audio) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      audio = new AC();
    } catch (e) {
      return null;
    }
  }
  if (audio.state === "suspended") audio.resume().catch(function () {});
  return audio;
}

// The chime into `ctx` (an AudioContext, or an OfflineAudioContext to check it), from `t0`: B5 then
// E6, a fourth up, each a sine with a little of its octave and twelfth for a bell-like tone.
function chimeInto(ctx, t0) {
  const out = ctx.createGain();
  out.gain.value = 0.3;
  out.connect(ctx.destination);
  [[987.77, 0, 0.4], [1318.51, 0.13, 1.2]].forEach(function (note) {
    const freq = note[0], start = t0 + note[1], length = note[2];
    [[1, 1], [2, 0.16], [3, 0.04]].forEach(function (partial) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq * partial[0];
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(partial[1], start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + length / partial[0]);
      osc.connect(gain);
      gain.connect(out);
      osc.start(start);
      osc.stop(start + length + 0.05);
    });
  });
  return t0 + 0.13 + 1.25;
}

function chime() {
  const ctx = audioContext();
  if (ctx) chimeInto(ctx, ctx.currentTime + 0.05);
}

// Sets the timer for the next event's chime. Called with every render of the next event, so a
// moved event, a new next event or a changed setting is picked up. A moment already passed (the
// card started late, or the PC was asleep) is not chimed for afterwards.
function armAlert() {
  clearTimeout(alertTimer);
  if (alertMinutes === null || !nextSettings.show || !nextData) return;
  const now = Date.now();
  const picked = pickNext(nextData.events || [], new Date(now));
  if (!picked) return;
  const start = picked.event.startDate.getTime();
  const key = picked.event.startDate.toISOString();
  const at = start - alertMinutes * 60000;
  if (key === alertedStart || at < now - 1000) return;
  alertTimer = setTimeout(function () {
    if (Date.now() > start + 60000) return; // woke up long after: too late to be useful
    alertedStart = key;
    alertNow();
  }, Math.max(0, at - now));
}

function readHighlightStyle() {
  const setting = query.get("highlight") || (typeof alertHighlight !== "undefined" && alertHighlight !== null ? String(alertHighlight) : "flash");
  return HIGHLIGHT_STYLES.includes(setting) ? setting : "flash";
}

function applyAlertSettings() {
  const minutes = readAlertMinutes();
  const style = readHighlightStyle();
  if (minutes === alertMinutes && style === highlightStyle) return;
  if (minutes !== alertMinutes) alertedStart = "";
  alertMinutes = minutes;
  highlightStyle = style;
  if (icueReady && minutes !== null) previewAlert(); // let the user hear and see it when choosing
  renderNext();
}

// The chime and the moving part of the highlight, then the still part (through renderNext).
function alertNow() {
  chime();
  burst();
  renderNext();
}

function previewAlert() {
  previewUntil = Date.now() + PREVIEW_MS;
  alertNow();
  setTimeout(renderNext, PREVIEW_MS + 50);
}

function burst() {
  const card = document.querySelector(".card");
  card.dataset.alertStyle = highlightStyle;
  card.classList.remove("alert-burst");
  void card.offsetWidth; // so the animation starts again
  card.classList.add("alert-burst");
  if (highlightStyle === "edge") runEdgeLight();
  clearTimeout(burstTimer);
  burstTimer = setTimeout(function () { card.classList.remove("alert-burst"); }, BURST_MS);
}

// A light running three times around the card's edge, with a tail and a halo: dashes on the edge's
// outline, their heads together. The outline's length is measured, so the light keeps one speed around the
// rounded corners on every slot.
function runEdgeLight() {
  [["edgeHalo", 0.07], ["edgeTail", 0.16], ["edgeHead", 0.05]].forEach(function (part) {
    const rect = document.getElementById(part[0]);
    if (!rect.getTotalLength || !rect.animate) return;
    const around = rect.getTotalLength();
    const dash = around * part[1];
    rect.style.strokeDasharray = dash + "px " + (around - dash) + "px";
    rect.animate([{ strokeDashoffset: dash + "px" }, { strokeDashoffset: dash - around + "px" }], { duration: 1400, iterations: 3 });
    rect.animate([{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.82 }, { opacity: 0 }], { duration: 4200, easing: "ease-in-out" });
  });
}

// The still part: from the chime's moment (or while a sample is shown) until the event starts.
function showAlerting(picked, now) {
  const card = document.querySelector(".card");
  card.dataset.alertStyle = highlightStyle;
  const alerting = Boolean(picked) && alertMinutes !== null && highlightStyle !== "none" &&
    (now.getTime() >= picked.event.startDate.getTime() - alertMinutes * 60000 || Date.now() < previewUntil);
  card.classList.toggle("is-alerting", alerting);
  if (!alerting) return;
  document.getElementById("upNextTime").textContent = timeText(picked.event.startDate);
  document.getElementById("upNextTitle").textContent = picked.event.title || "(no title)";
  document.getElementById("upNextRel").textContent = untilText(picked.event.startDate - now);
}

function renderNext() {
  armAlert();
  const row = document.getElementById("next");
  const set = function (id, text) { document.getElementById(id).textContent = text; };
  if (!nextSettings.show) {
    row.hidden = true;
    showAlerting(null);
    return;
  }
  if (nextProblem) {
    showAlerting(null);
    row.hidden = false;
    row.classList.add("is-note");
    set("nextLabel", "NEXT");
    set("nextTime", "");
    set("nextTitle", nextProblem);
    set("nextRel", "");
    return;
  }
  const now = new Date();
  const picked = nextData ? pickNext(nextData.events || [], now) : null;
  showAlerting(picked, now);
  if (!picked) {
    row.hidden = true;
    return;
  }
  row.hidden = false;
  row.classList.remove("is-note");
  set("nextLabel", picked.tomorrow ? "TOMORROW" : "NEXT");
  set("nextTime", timeText(picked.event.startDate));
  set("nextTitle", picked.event.title || "(no title)");
  set("nextRel", picked.tomorrow ? "" : untilText(picked.event.startDate - now));
}

// ---- Rendering ----

function formatTemp(value) {
  return Number.isFinite(value) ? Math.round(value) + "°" : "--°";
}

function renderToday(today) {
  document.getElementById("dayNumber").textContent = pad2(today.getDate());
  document.getElementById("weekday").textContent = WEEKDAYS[today.getDay()];
  document.getElementById("monthYear").textContent = MONTHS[today.getMonth()] + " " + today.getFullYear();
}

function createDayItem(date, isToday) {
  const item = document.createElement("li");
  item.className = isToday ? "day is-today" : "day";
  item.dataset.date = dateKey(date);

  const parts = [
    ["day-label", isToday ? "TODAY" : WEEKDAYS[date.getDay()]],
    ["day-date", pad2(date.getDate())],
    ["day-icon", ""],
    ["day-temps", ""],
    ["day-mark", ""]
  ];
  for (const [className, text] of parts) {
    const span = document.createElement("span");
    span.className = className;
    span.textContent = text;
    item.appendChild(span);
  }
  return item;
}

function renderWeek(today) {
  const fragment = document.createDocumentFragment();
  const count = daysShown();
  for (let offset = 0; offset < count; offset++) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset, 12, 0, 0);
    fragment.appendChild(createDayItem(date, offset === 0));
  }
  document.getElementById("week").replaceChildren(fragment);
}

function renderNowWeather() {
  const todayData = weather ? weather.days.get(renderedDateKey) : null;
  document.getElementById("nowIcon").innerHTML = weather ? WeatherIcons.svg(weather.now.code, NOW_ICON_STROKE) : "";
  document.getElementById("nowTemp").textContent = formatTemp(weather ? weather.now.temp : NaN);
  document.getElementById("nowRange").textContent =
    "H " + formatTemp(todayData ? todayData.max : NaN) + " / L " + formatTemp(todayData ? todayData.min : NaN);
}

function renderDayWeather(item) {
  const data = weather ? weather.days.get(item.dataset.date) : null;
  item.querySelector(".day-icon").innerHTML = data ? WeatherIcons.svg(data.code, DAY_ICON_STROKE) : "";
  const temps = item.querySelector(".day-temps");
  if (!data) {
    temps.replaceChildren();
    return;
  }
  const max = document.createElement("span");
  max.className = "temp-max";
  max.textContent = formatTemp(data.max);
  const min = document.createElement("span");
  min.className = "temp-min";
  min.textContent = formatTemp(data.min);
  temps.replaceChildren(max, min);
}

function renderWeather() {
  renderNowWeather();
  document.querySelectorAll("#week .day").forEach(renderDayWeather);
}

function render() {
  const today = getToday();
  renderedDateKey = dateKey(today);
  renderToday(today);
  renderWeek(today);
  renderWeather();
}

// Re-render when the date changes. A minute check also covers sleep and resume.
function renderIfDateChanged() {
  if (dateKey(getToday()) !== renderedDateKey) {
    render();
    refreshWeather();
  }
}

function onIcueDataUpdated() {
  applyBackgroundStyle();
  applySettings();
  applyNextSettings();
  applyAlertSettings();
}

function onIcueInitialized() {
  applyBackgroundStyle();
  render();
  applySettings();
  applyNextSettings();
  applyAlertSettings();
  icueReady = true;
}

// iCUE provides an `icueEvents` binding that is not a window property, so assign to the
// name itself. Outside iCUE the name does not exist and strict mode throws; fall back to window.
const icueHandlers = {
  onICUEInitialized: onIcueInitialized,
  onDataUpdated: onIcueDataUpdated
};
try {
  icueEvents = icueHandlers;
} catch (error) {
  window.icueEvents = icueHandlers;
}

applyBackgroundStyle();
render();
applySettings();
applyNextSettings();
applyAlertSettings();
setInterval(renderIfDateChanged, 60 * 1000);
setInterval(renderNext, 30 * 1000); // "in 25 min" moves on, and a started event gives way
narrowSlot.addEventListener("change", render);
// A tap lets the card play sound, where the host asks for one first.
document.addEventListener("pointerdown", function () {
  if (alertMinutes !== null) audioContext();
});

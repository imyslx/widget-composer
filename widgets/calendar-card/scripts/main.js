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
const query = new URLSearchParams(window.location.search);

const BACKGROUND_STYLES = ["opaque", "balanced", "rich", "light"];

let renderedDateKey = "";
let settings = { locationId: "", unit: "" };
let place = null;    // { latitude, longitude }
let weather = null;  // { now: { temp, code }, days: Map<dateKey, { code, max, min }> }
let refreshTimer = null;
let requestSeq = 0;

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
}

function onIcueInitialized() {
  applyBackgroundStyle();
  render();
  applySettings();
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
setInterval(renderIfDateChanged, 60 * 1000);
narrowSlot.addEventListener("change", render);

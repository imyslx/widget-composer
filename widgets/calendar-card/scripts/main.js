"use strict";

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DAYS_SHOWN = 7;

let renderedDateKey = "";

// For checking other dates in a browser: index.html?date=2026-12-31
// iCUE opens the widget without a query, so this only affects local checks.
function getToday() {
  const match = /[?&]date=(\d{4})-(\d{2})-(\d{2})/.exec(window.location.search);
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0);
  }
  return new Date();
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function dateKey(date) {
  return date.getFullYear() + "-" + (date.getMonth() + 1) + "-" + date.getDate();
}

function renderToday(today) {
  document.getElementById("dayNumber").textContent = pad2(today.getDate());
  document.getElementById("weekday").textContent = WEEKDAYS[today.getDay()];
  document.getElementById("monthYear").textContent = MONTHS[today.getMonth()] + " " + today.getFullYear();
}

function createDayItem(date, isToday) {
  const item = document.createElement("li");
  item.className = isToday ? "day is-today" : "day";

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
  const week = document.getElementById("week");
  const fragment = document.createDocumentFragment();
  for (let offset = 0; offset < DAYS_SHOWN; offset++) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset, 12, 0, 0);
    fragment.appendChild(createDayItem(date, offset === 0));
  }
  week.replaceChildren(fragment);
}

function render() {
  const today = getToday();
  renderToday(today);
  renderWeek(today);
  renderedDateKey = dateKey(today);
}

// Re-render when the date changes. A minute check also covers sleep and resume.
function renderIfDateChanged() {
  if (dateKey(getToday()) !== renderedDateKey) {
    render();
  }
}

// iCUE reads this global. Assign via window so strict mode does not throw outside iCUE.
window.icueEvents = {
  onICUEInitialized: render,
  onDataUpdated: render
};

render();
setInterval(renderIfDateChanged, 60 * 1000);

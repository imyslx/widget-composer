"use strict";

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

function renderToday() {
  const now = new Date();
  document.getElementById("dayNumber").textContent = String(now.getDate());
  document.getElementById("weekday").textContent = WEEKDAYS[now.getDay()];
  document.getElementById("monthYear").textContent = MONTHS[now.getMonth()] + " " + now.getFullYear();
}

function scheduleNextMidnight() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  setTimeout(function () {
    renderToday();
    scheduleNextMidnight();
  }, next - now);
}

// iCUE reads this global. Assign via window so strict mode does not throw outside iCUE.
window.icueEvents = {
  onICUEInitialized: renderToday,
  onDataUpdated: renderToday
};

renderToday();
scheduleNextMidnight();

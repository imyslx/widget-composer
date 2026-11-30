// The events of an iCal calendar (the text of a .ics file) that have not ended by `now` and start
// before `until`, with repeating events expanded. Uses ical.js, which follows the iCal standard:
// repeat rules (RRULE, RDATE), dates left out (EXDATE), single occurrences moved or changed
// (RECURRENCE-ID), and time zones given in the file (VTIMEZONE).
//
// An event: { title, start, end, allDay, location } with start and end as Date (an all-day event
// starts at its date's local midnight). Cancelled events and occurrences are left out.

import ICAL from "ical.js";

const MAX_STEPS = 100000; // occurrences looked at per repeating event, at most

function registerTimezones(calendar) {
  for (const vtimezone of calendar.getAllSubcomponents("vtimezone")) {
    const tzid = vtimezone.getFirstPropertyValue("tzid");
    if (tzid && !ICAL.TimezoneService.has(tzid)) ICAL.TimezoneService.register(vtimezone);
  }
}

function cancelled(component) {
  return String(component.getFirstPropertyValue("status") || "").toUpperCase() === "CANCELLED";
}

function toEvent(item, startDate, endDate) {
  const allDay = startDate.isDate;
  const start = startDate.toJSDate();
  let end = endDate ? endDate.toJSDate() : null;
  if (!end || end <= start) end = new Date(start.getTime() + (allDay ? 86400000 : 0));
  return {
    title: String(item.summary || "").trim(),
    start,
    end,
    allDay,
    location: String(item.location || "").trim()
  };
}

export function eventsBetween(icsText, now, until) {
  const calendar = new ICAL.Component(ICAL.parse(icsText));
  registerTimezones(calendar);
  const vevents = calendar.getAllSubcomponents("vevent");

  // single occurrences that were moved or changed, by the event they belong to
  const exceptions = new Map();
  for (const v of vevents) {
    if (!v.hasProperty("recurrence-id")) continue;
    const uid = v.getFirstPropertyValue("uid");
    if (!exceptions.has(uid)) exceptions.set(uid, []);
    exceptions.get(uid).push(v);
  }

  const out = [];
  const keep = (item, startDate, endDate) => {
    if (cancelled(item.component)) return;
    const e = toEvent(item, startDate, endDate);
    if (e.end > now && e.start < until) out.push(e);
  };

  for (const v of vevents) {
    if (v.hasProperty("recurrence-id")) continue; // handled with its event
    const uid = v.getFirstPropertyValue("uid");
    let event;
    try {
      event = new ICAL.Event(v, { exceptions: exceptions.get(uid) || [], strictExceptions: true });
    } catch (e) {
      continue; // an event the library cannot read: leave it out
    }
    if (!event.startDate) continue;
    if (!event.isRecurring()) {
      keep(event, event.startDate, event.endDate);
      continue;
    }
    if (cancelled(v)) continue;
    // occurrences are looked at by their original time; one moved into the window from up to 60
    // days later is still found
    const lookUntil = new Date(until.getTime() + 60 * 86400000);
    const it = event.iterator();
    for (let steps = 0; steps < MAX_STEPS; steps++) {
      const next = it.next();
      if (!next) break;
      if (next.toJSDate() >= lookUntil) break;
      const o = event.getOccurrenceDetails(next);
      keep(o.item, o.startDate, o.endDate);
    }
  }
  // occurrences moved into the window from a date outside it are found through their own event
  // above; an exception whose event is not in the file is shown on its own
  const masters = new Set(vevents.filter((v) => !v.hasProperty("recurrence-id")).map((v) => v.getFirstPropertyValue("uid")));
  for (const [uid, list] of exceptions) {
    if (masters.has(uid)) continue;
    for (const v of list) {
      const e = new ICAL.Event(v);
      keep(e, e.startDate, e.endDate);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

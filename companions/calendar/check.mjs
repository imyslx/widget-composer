// Checks events.mjs on a calendar made to be tricky: a weekly event on three days with one date
// left out, one occurrence cancelled and one moved, a one-off event in UTC, an all-day event, and
// a daily event running since 2015. An all-day event starts at its date's local midnight, so run
// it in Japan's time zone: TZ=Asia/Tokyo node check.mjs
import { eventsBetween } from "./events.mjs";

const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//check//EN
BEGIN:VTIMEZONE
TZID:Asia/Tokyo
BEGIN:STANDARD
TZOFFSETFROM:+0900
TZOFFSETTO:+0900
TZNAME:JST
DTSTART:19700101T000000
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
UID:standup
SUMMARY:Standup
DTSTART;TZID=Asia/Tokyo:20260105T100000
DTEND;TZID=Asia/Tokyo:20260105T101500
RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR
EXDATE;TZID=Asia/Tokyo:20261202T100000
END:VEVENT
BEGIN:VEVENT
UID:standup
RECURRENCE-ID;TZID=Asia/Tokyo:20261130T100000
SUMMARY:Standup
STATUS:CANCELLED
DTSTART;TZID=Asia/Tokyo:20261130T100000
DTEND;TZID=Asia/Tokyo:20261130T101500
END:VEVENT
BEGIN:VEVENT
UID:standup
RECURRENCE-ID;TZID=Asia/Tokyo:20261204T100000
SUMMARY:Moved standup
DTSTART;TZID=Asia/Tokyo:20261204T150000
DTEND;TZID=Asia/Tokyo:20261204T151500
END:VEVENT
BEGIN:VEVENT
UID:call
SUMMARY:Call in UTC
DTSTART:20261201T140000Z
DTEND:20261201T150000Z
END:VEVENT
BEGIN:VEVENT
UID:holiday
SUMMARY:All day
DTSTART;VALUE=DATE:20261201
DTEND;VALUE=DATE:20261202
END:VEVENT
BEGIN:VEVENT
UID:daily
SUMMARY:Daily since 2015
DTSTART;TZID=Asia/Tokyo:20150101T080000
DTEND;TZID=Asia/Tokyo:20150101T083000
RRULE:FREQ=DAILY
END:VEVENT
END:VCALENDAR
`.replace(/\n/g, "\r\n");

const now = new Date("2026-11-30T09:00:00+09:00");
const until = new Date("2026-12-05T00:00:00+09:00");
const tokyo = (d) => d.toLocaleString("sv-SE", { timeZone: "Asia/Tokyo" }).slice(0, 16);
const got = eventsBetween(ics, now, until).map((e) => `${tokyo(e.start)} ${e.allDay ? "(all day) " : ""}${e.title}`);
const want = [
  "2026-12-01 00:00 (all day) All day",
  "2026-12-01 08:00 Daily since 2015",
  "2026-12-01 23:00 Call in UTC",
  "2026-12-02 08:00 Daily since 2015",
  "2026-12-03 08:00 Daily since 2015",
  "2026-12-04 08:00 Daily since 2015",
  "2026-12-04 15:00 Moved standup"
];
let ok = true;
for (let i = 0; i < Math.max(got.length, want.length); i++) {
  const same = got[i] === want[i];
  ok = ok && same;
  console.log(`${same ? "ok  " : "DIFF"} ${got[i] ?? "(none)"}${same ? "" : `   (want ${want[i] ?? "(none)"})`}`);
}
console.log(ok ? "all as expected" : "something differs");
process.exitCode = ok ? 0 : 1;

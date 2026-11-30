// Calendar companion for the Calendar Card widget.
//
// iCUE's widgets cannot read an iCal link themselves: calendar services do not let other pages
// read them (no CORS), and iCUE keeps that rule. So this small program, running on the same
// computer, reads the links the card sends and returns the coming events, repeating events
// expanded (events.mjs).
//
//   GET /events?cal=<iCal link>&cal=<iCal link>...   ->  { now, events: [...], errors: [...] }
//   GET /system                                       ->  { memory: { total, free } } in bytes,
//                                                         for the PC Status card (iCUE's sensors
//                                                         do not give widgets the memory in use)
//   GET /                                             ->  what is running
//
// It listens on this computer only (127.0.0.1), answers only iCUE's widgets (pages from file://)
// and pages served on this computer (such as the Composer's editor), and reads only http(s)
// links to hosts outside this computer and its network. The links are not logged.
//
// Usage: node server.mjs   (the port is 47615, or CALENDAR_COMPANION_PORT; to try it with a
// calendar file served on this computer, set CALENDAR_COMPANION_ALLOW_LOCAL=1). To start it each
// time you sign in to Windows, with no window: node autostart.mjs on

import http from "node:http";
import os from "node:os";
import { eventsBetween } from "./events.mjs";

const PORT = Number(process.env.CALENDAR_COMPANION_PORT) || 47615;
const HOST = "127.0.0.1";
const VERSION = "0.3.0";
const CACHE_MS = 5 * 60 * 1000;    // a calendar is read again after this long
const TIMEOUT_MS = 15000;
const MAX_CALENDARS = 10;
const MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_HOURS = 72;          // how far ahead events are returned
const MAX_HOURS = 24 * 14;

const cache = new Map(); // link -> { at, text }

// Pages that may ask: iCUE's widgets (file://, or "null"), and pages served on this computer.
function originAllowed(origin) {
  if (!origin || origin === "null" || origin === "file://") return true;
  try {
    const u = new URL(origin);
    return u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  } catch (e) {
    return false;
  }
}

// Links that may be read: http(s), to a host outside this computer and its local network.
function linkAllowed(link) {
  let u;
  try {
    u = new URL(link);
  } catch (e) {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  // for trying things out: CALENDAR_COMPANION_ALLOW_LOCAL=1 also reads links on this computer
  if (process.env.CALENDAR_COMPANION_ALLOW_LOCAL === "1" && (h === "127.0.0.1" || h === "localhost")) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h === "::1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) return false;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 127 || a === 10 || a === 0 || (a === 169 && b === 254) || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127)) return false;
  }
  return true;
}

async function readCalendar(link) {
  const cached = cache.get(link);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.text;
  try {
    const res = await fetch(link, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "follow", headers: { Accept: "text/calendar, */*" } });
    if (!res.ok) throw new Error(`the calendar answered ${res.status}`);
    if (Number(res.headers.get("content-length") || 0) > MAX_BYTES) throw new Error("the calendar is too large");
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error("the calendar is too large");
    if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("the link is not an iCal calendar");
    cache.set(link, { at: Date.now(), text });
    return text;
  } catch (e) {
    if (cached) return cached.text; // keep showing what was read last
    throw e;
  }
}

function send(res, status, body, origin) {
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", Vary: "Origin" };
  if (origin && originAllowed(origin)) headers["Access-Control-Allow-Origin"] = origin;
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

async function events(url, origin, res) {
  const links = [...new Set(url.searchParams.getAll("cal").map((s) => s.trim()).filter(Boolean))].slice(0, MAX_CALENDARS);
  const hours = Math.max(1, Math.min(MAX_HOURS, Number(url.searchParams.get("hours")) || DEFAULT_HOURS));
  const now = new Date();
  const until = new Date(now.getTime() + hours * 3600000);
  const out = [];
  const errors = [];
  await Promise.all(links.map(async (link, calendar) => {
    if (!linkAllowed(link)) {
      errors.push({ calendar, error: "only http(s) links to calendars on the internet are read" });
      return;
    }
    try {
      for (const e of eventsBetween(await readCalendar(link), now, until)) out.push({ calendar, ...e });
    } catch (e) {
      errors.push({ calendar, error: String(e && e.message ? e.message : e) });
      console.warn(`calendar ${calendar + 1} (${new URL(link).hostname}): ${e && e.message ? e.message : e}`);
    }
  }));
  out.sort((a, b) => a.start - b.start);
  send(res, 200, {
    now: now.toISOString(),
    events: out.map((e) => ({ ...e, start: e.start.toISOString(), end: e.end.toISOString() })),
    errors
  }, origin);
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (!originAllowed(origin)) {
    send(res, 403, { error: "this companion answers only iCUE's widgets and pages on this computer" });
    return;
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": origin || "*", "Access-Control-Allow-Methods": "GET", Vary: "Origin" });
    res.end();
    return;
  }
  if (req.method !== "GET") {
    send(res, 405, { error: "only GET" }, origin);
    return;
  }
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  try {
    if (url.pathname === "/events") await events(url, origin, res);
    // free is what Windows can still give programs (its "available"); in use = total - free
    else if (url.pathname === "/system") send(res, 200, { memory: { total: os.totalmem(), free: os.freemem() } }, origin);
    else if (url.pathname === "/") send(res, 200, { name: "Calendar companion", version: VERSION, port: PORT, pid: process.pid, calendarsRead: cache.size }, origin);
    else send(res, 404, { error: "not found" }, origin);
  } catch (e) {
    send(res, 500, { error: String(e && e.message ? e.message : e) }, origin);
  }
});

server.on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `port ${PORT} is in use: is the companion running already?` : e.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => console.log(`Calendar companion ${VERSION}: http://${HOST}:${PORT}/`));

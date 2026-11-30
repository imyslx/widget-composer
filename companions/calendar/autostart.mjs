// Starts the calendar companion each time you sign in to Windows, with no window.
//
//   node autostart.mjs on       put a shortcut in the Startup folder, and start the companion now
//   node autostart.mjs off      take the shortcut away, and stop the companion
//   node autostart.mjs status   whether the shortcut is there and the companion is running
//
// The shortcut runs PowerShell with no window, which starts node with no window. What the
// companion prints goes to %USERPROFILE%\.widget-composer-calendar\server.log and server.err.log
// (the calendar links are never printed).

import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATUS_URL = "http://127.0.0.1:47615/"; // the port the Calendar Card asks
const LOG_DIR = path.join(homedir(), ".widget-composer-calendar");
const POWERSHELL = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const SHORTCUT = path.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "Widget Composer Calendar Companion.lnk");

// a PowerShell string in single quotes
const quote = (s) => "'" + String(s).replace(/'/g, "''") + "'";

// What the shortcut runs (after "powershell -NoProfile -WindowStyle Hidden -Command").
function startCommand() {
  return [
    `$d=${quote(LOG_DIR)}`,
    "New-Item -ItemType Directory -Force $d | Out-Null",
    `Start-Process -FilePath ${quote(process.execPath)} -ArgumentList 'server.mjs' -WorkingDirectory ${quote(HERE)}` +
      " -WindowStyle Hidden -RedirectStandardOutput ($d+'\\server.log') -RedirectStandardError ($d+'\\server.err.log')"
  ].join("; ");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The running companion's status ({ name, version, port, pid, ... }), or null.
async function running() {
  try {
    const res = await fetch(STATUS_URL, { signal: AbortSignal.timeout(2000) });
    const data = await res.json();
    return data && data.name === "Calendar companion" ? data : null;
  } catch (e) {
    return null;
  }
}

async function waitFor(up) {
  for (let i = 0; i < 40; i++) {
    const now = await running();
    if (Boolean(now) === up) return now;
    await sleep(250);
  }
  return up ? null : await running();
}

function makeShortcut() {
  const env = {
    ...process.env,
    WCC_LINK: SHORTCUT,
    WCC_TARGET: POWERSHELL,
    WCC_ARGS: `-NoProfile -WindowStyle Hidden -Command "${startCommand()}"`,
    WCC_DIR: HERE
  };
  execFileSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command",
    "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:WCC_LINK); " +
    "$s.TargetPath = $env:WCC_TARGET; $s.Arguments = $env:WCC_ARGS; $s.WorkingDirectory = $env:WCC_DIR; " +
    "$s.WindowStyle = 7; $s.Description = 'Calendar companion for the Calendar Card widget'; $s.Save()"
  ], { env, stdio: ["ignore", "ignore", "inherit"] });
}

async function on() {
  if (!existsSync(path.join(HERE, "node_modules", "ical.js"))) {
    console.error("Run npm install in this folder first.");
    process.exitCode = 1;
    return;
  }
  makeShortcut();
  console.log(`The companion starts each time you sign in to Windows (${SHORTCUT}).`);
  const now = await running();
  if (now) {
    console.log(`It is running already (version ${now.version}).`);
    return;
  }
  // PowerShell's Start-Process starts the companion as a process of its own, so PowerShell returns
  // at once. (Started "detached", with no console, Windows PowerShell runs nothing at all.)
  execFileSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", startCommand()], { stdio: "ignore", windowsHide: true });
  const started = await waitFor(true);
  if (started) console.log(`Started (version ${started.version}). Its log: ${LOG_DIR}`);
  else console.error(`It did not start: see ${path.join(LOG_DIR, "server.err.log")}`);
}

async function off() {
  if (existsSync(SHORTCUT)) {
    rmSync(SHORTCUT);
    console.log("The companion no longer starts when you sign in.");
  } else {
    console.log("The companion was not set to start when you sign in.");
  }
  const now = await running();
  if (!now) return;
  if (!now.pid) {
    console.log("A companion is running but cannot be stopped from here: end Node.js in Task Manager.");
    return;
  }
  process.kill(now.pid);
  console.log((await waitFor(false)) ? "It did not stop." : "Stopped the companion.");
}

async function status() {
  const now = await running();
  console.log(existsSync(SHORTCUT) ? "Starts when you sign in: yes" : "Starts when you sign in: no");
  console.log(now ? `Running: yes (version ${now.version}, port ${now.port})` : "Running: no");
}

const commands = { on, off, status };
const command = commands[process.argv[2]];
if (process.platform !== "win32") {
  console.error("This sets up Windows' Startup folder: it runs on Windows only (as iCUE does).");
  process.exitCode = 1;
} else if (!command) {
  console.error("Usage: node autostart.mjs on | off | status");
  process.exitCode = 1;
} else {
  await command();
}

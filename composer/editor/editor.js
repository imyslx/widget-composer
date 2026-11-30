// Widget Composer editor: load widgets, place them on a slot, and export one .icuewidget.
//
// Widgets are shown live in iframes. Their files are kept in Cache Storage and served by sw.js
// (so the page must come from a web server, not file://). Each preview frame first runs
// preview.js, which stands in for iCUE; this page then calls the widget's icueEvents, as the
// composed widget does on the device. The loaded widgets and the layout are kept in IndexedDB.
//
// The widgets run with this page's origin, as they do together in iCUE: load only widgets you
// trust.

import { SLOTS, attr, readWidget, layerIdFor, compose, backgroundKind, webPageHost, webPageAddress, youtubeVideo, isYoutubeAddress, BACKGROUND_HELP, isTabGroup, allLayers, RUNTIME_FILES } from "../core/compose.js";

// tabs.js (loaded by the page as a classic script) draws the tab bars, as in the composed widget.
const ComposerTabs = window.ComposerTabs;
import { readZip, writeZip } from "../core/zip.js";

const $ = (id) => document.getElementById(id);
const VFS = "composer-vfs";
const GRID = 8;
const MIN_W = 120;
const MIN_H = 80;
const TYPES = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8", json: "application/json; charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg",
  jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", ico: "image/x-icon", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf",
  otf: "font/otf", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", mp4: "video/mp4", webm: "video/webm", txt: "text/plain; charset=utf-8"
};

// What iCUE gives a widget, as far as the editor can stand in for it.
const ICUE = {
  iCUELanguage: (navigator.language || "en").slice(0, 2),
  fpsLimit: 30,
  default24HourFormat: () => "24h",
  defaultTemperatureUnit: () => "\u00b0C",
  defaultTimeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  allTimeZones: () => (Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : [Intl.DateTimeFormat().resolvedOptions().timeZone]),
  formatUserLocaleDate: () => new Date().toLocaleDateString()
};

const state = {
  widgets: new Map(), // key -> { key, info, files }
  project: newProject(),
  selected: null,     // a layer's uid
  mode: "edit",
  zoom: 1,
  frames: new Map(),  // layer uid -> { el, frame, src, parent }
  groupEls: new Map(), // tab group uid -> { el, members, bar }
  background: null    // { name, type, bytes } or null
};

function newProject() {
  return { id: "io.github.yourname.desk", name: "Desk", author: "", version: "0.1.0", description: "Widgets composed with Widget Composer", canvas: { ...SLOTS.L }, layers: [] };
}

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

// ---- messages ----

let statusTimer = null;
function status(message, error = false) {
  const el = $("status");
  el.textContent = message;
  el.classList.toggle("error", error);
  clearTimeout(statusTimer);
  if (message && !error) statusTimer = setTimeout(() => { el.textContent = ""; }, 8000);
}

// ---- storage (IndexedDB) ----

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("widget-composer", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("widgets", { keyPath: "key" });
      req.result.createObjectStore("kv");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name, mode, work) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const req = work(tx.objectStore(name));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
  });
}

let saveTimer = null;
function saveProject() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    store("kv", "readwrite", (s) => s.put(JSON.parse(JSON.stringify(state.project)), "project")).catch(() => {});
  }, 300);
}

// ---- widgets ----

function vfsUrl(key, path) {
  return new URL("vfs/" + encodeURIComponent(key) + "/" + path.split("/").map(encodeURIComponent).join("/"), location.href).href;
}

function withPreview(html) {
  const tag = '<script src="../../preview.js"></script>';
  const m = /<head\b[^>]*>/i.exec(html);
  return m ? html.slice(0, m.index + m[0].length) + tag + html.slice(m.index + m[0].length) : tag + html;
}

async function cacheWidget(key, files) {
  const cache = await caches.open(VFS);
  await Promise.all([...files].map(([path, bytes]) => {
    const body = path === "index.html" ? new TextEncoder().encode(withPreview(new TextDecoder().decode(bytes))) : bytes;
    const type = TYPES[path.split(".").pop().toLowerCase()] || "application/octet-stream";
    return cache.put(vfsUrl(key, path), new Response(body, { headers: { "Content-Type": type } }));
  }));
}

async function addWidget(files, save = true) {
  const info = readWidget(files);
  const m = info.manifest;
  const key = `${m.id || m.name || "widget"}@${m.version || "0"}`;
  state.widgets.set(key, { key, info, files });
  await cacheWidget(key, files);
  if (save) {
    await store("widgets", "readwrite", (s) => s.put({ key, files: [...files] })).catch(() => {});
    // Loading another version of a widget moves the layers that use it to the new one; their
    // place and starting settings stay (settings the new version no longer has are left out).
    const older = [...state.widgets.values()].filter((w) => w.key !== key && m.id && w.info.manifest.id === m.id).map((w) => w.key);
    let moved = 0;
    for (const layer of allLayers(state.project)) {
      if (older.includes(layer.widget)) { layer.widget = key; moved++; }
    }
    if (moved) {
      saveProject();
      for (const old of older) await removeWidget(old);
    }
  }
  return key;
}

async function removeWidget(key) {
  state.widgets.delete(key);
  await store("widgets", "readwrite", (s) => s.delete(key)).catch(() => {});
  const cache = await caches.open(VFS);
  const prefix = new URL("vfs/" + encodeURIComponent(key) + "/", location.href).href;
  for (const req of await cache.keys()) if (req.url.startsWith(prefix)) await cache.delete(req);
  renderAll();
}

// Widgets found in a set of files from a folder: every folder that has index.html and
// manifest.json directly in it (the outermost ones).
function widgetsInFolder(all) {
  const roots = [];
  for (const path of all.keys()) {
    if (!path.endsWith("index.html")) continue;
    const prefix = path.slice(0, -"index.html".length);
    if (all.has(prefix + "manifest.json")) roots.push(prefix);
  }
  const outer = roots.filter((r) => !roots.some((o) => o !== r && r.startsWith(o)));
  return outer.map((prefix) => {
    const files = new Map();
    for (const [path, bytes] of all) if (path.startsWith(prefix)) files.set(path.slice(prefix.length), bytes);
    return files;
  });
}

async function loadFromFolderFiles(list) {
  const all = new Map();
  for (const f of list) {
    const path = (f.webkitRelativePath || f.name).split("/").slice(1).join("/");
    if (path) all.set(path, new Uint8Array(await f.arrayBuffer()));
  }
  return loadFolders(all);
}

async function loadFolders(all) {
  const found = widgetsInFolder(all);
  if (!found.length) throw new Error("no widget in that folder (a widget folder has index.html and manifest.json)");
  const names = [];
  for (const files of found) names.push(state.widgets.get(await addWidget(files)).info.manifest.name);
  status(`Loaded ${names.join(", ")}`);
  renderAll();
}

async function loadPackages(list) {
  const names = [];
  for (const f of list) {
    try {
      const files = await readZip(new Uint8Array(await f.arrayBuffer()));
      names.push(state.widgets.get(await addWidget(files)).info.manifest.name);
    } catch (e) {
      status(`${f.name}: ${e.message}`, true);
      return;
    }
  }
  if (names.length) status(`Loaded ${names.join(", ")}`);
  renderAll();
}

// Files and folders dropped on the page.
async function readEntry(entry, prefix, out) {
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    out.set(prefix + entry.name, new Uint8Array(await file.arrayBuffer()));
  } else if (entry.isDirectory) {
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      for (const child of batch) await readEntry(child, prefix + entry.name + "/", out);
    }
  }
}

async function onDrop(event) {
  event.preventDefault();
  $("stageArea").classList.remove("dropping");
  const items = [...(event.dataTransfer.items || [])];
  const packages = [];
  const folder = new Map();
  for (const item of items) {
    const entry = item.webkitGetAsEntry && item.webkitGetAsEntry();
    if (entry && entry.isDirectory) await readEntry(entry, "", folder);
    else if (item.kind === "file") packages.push(item.getAsFile());
  }
  try {
    if (packages.length) await loadPackages(packages);
    if (folder.size) await loadFolders(new Map([...folder].map(([p, b]) => [p.split("/").slice(1).join("/"), b])));
  } catch (e) {
    status(e.message, true);
  }
}

// ---- settings (preview values and starting values) ----

function decodeEntities(s) {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

function evaluate(expr) {
  if (expr === undefined || expr === null || String(expr).trim() === "") return undefined;
  try {
    return Function("iCUE", "tr", `"use strict"; return (${decodeEntities(expr)});`)(ICUE, (s) => s);
  } catch (e) {
    return undefined;
  }
}

// A value as an expression iCUE can read in data-default (plain ASCII, no double quotes).
function toExpression(value) {
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  const s = String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/[^\x20-\x7e]|["<>&]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  return `'${s}'`;
}

function layerValues(layer) {
  const w = state.widgets.get(layer.widget);
  if (!w) return {};
  const out = {};
  for (const p of w.info.properties) {
    const own = layer.settings && Object.prototype.hasOwnProperty.call(layer.settings, p.name);
    const v = evaluate(own ? layer.settings[p.name] : p.defaultValue);
    if (v !== undefined) out[p.name] = v;
  }
  return out;
}

window.composerPreview = {
  icue: ICUE,
  values: (id) => {
    const layer = allLayers(state.project).find((l) => l.uid === id);
    return layer ? layerValues(layer) : {};
  }
};

// Gives a layer's frame its values and calls its handler, as the composed widget's runtime does.
function relay(layer, eventName) {
  if (isWeb(layer)) return; // a web page is not a widget: nothing to relay
  const entry = state.frames.get(layer.uid);
  if (!entry) return;
  try {
    const w = entry.frame.contentWindow;
    if (!w) return;
    Object.assign(w, layerValues(layer));
    let handlers;
    try { handlers = w.Function("return typeof icueEvents !== 'undefined' ? icueEvents : undefined")(); } catch (e) { handlers = w.icueEvents; }
    if (handlers && typeof handlers[eventName] === "function") handlers[eventName]();
  } catch (e) {
    console.warn("preview relay failed", e);
  }
}

// ---- layers ----

// Where a uid is: { item, group } (group is the tab group holding the item, or null).
function findEntry(id) {
  for (const e of state.project.layers) {
    if (e.uid === id) return { item: e, group: null };
    if (isTabGroup(e)) for (const m of e.members) if (m.uid === id) return { item: m, group: e };
  }
  return null;
}

function selectedLayer() {
  const f = findEntry(state.selected);
  return f ? f.item : null;
}

// The entry on the slot that holds the selection: a layer, or the tab group of a selected tab.
function selectedTop() {
  const f = findEntry(state.selected);
  return f ? f.group || f.item : null;
}

// Every id in use (layers, tabs and tab groups).
function allIds() {
  return new Set([...state.project.layers.filter(isTabGroup).map((g) => g.id), ...allLayers(state.project).map((l) => l.id)]);
}

function snap(v, free) {
  return free ? Math.round(v) : Math.round(v / GRID) * GRID;
}

// A layer stays inside the slot, unless it may go outside ("Allow outside": for showing only a
// part of a widget or page). Then it may be up to OUTSIDE_SCALE times the slot and stick out of
// any side, keeping at least MIN_VISIBLE px on the slot so it can still be found and grabbed.
const OUTSIDE_SCALE = 3;
const MIN_VISIBLE = 48;

function canGoOutside(layer) {
  return layer.outside === true;
}

function clampLayer(l) {
  const { width: W, height: H } = state.project.canvas;
  if (canGoOutside(l)) {
    l.width = Math.max(MIN_W, Math.min(W * OUTSIDE_SCALE, Math.round(l.width)));
    l.height = Math.max(MIN_H, Math.min(H * OUTSIDE_SCALE, Math.round(l.height)));
    l.x = Math.max(MIN_VISIBLE - l.width, Math.min(W - MIN_VISIBLE, Math.round(l.x)));
    l.y = Math.max(MIN_VISIBLE - l.height, Math.min(H - MIN_VISIBLE, Math.round(l.y)));
    return;
  }
  l.width = Math.max(MIN_W, Math.min(W, Math.round(l.width)));
  l.height = Math.max(MIN_H, Math.min(H, Math.round(l.height)));
  l.x = Math.max(0, Math.min(W - l.width, Math.round(l.x)));
  l.y = Math.max(0, Math.min(H - l.height, Math.round(l.y)));
}

// Whether resizing a layer keeps its width to height ratio (on unless turned off).
function keepsRatio(layer) {
  return layer.keepRatio !== false;
}

// A size and place after resizing from `handle` by (dx, dy) canvas px, keeping the ratio of
// `start`. The side or corner across from the handle stays put. The side the pointer leads is
// snapped, and the size is fitted inside the canvas (or, outside allowed, under the largest size)
// and above the minimum.
function resizeKeepingRatio(start, handle, dx, dy, free, outside) {
  const { width: W, height: H } = state.project.canvas;
  const ratio = start.width / start.height;
  let w = start.width + (handle.includes("e") ? dx : handle.includes("w") ? -dx : 0);
  let h = start.height + (handle.includes("s") ? dy : handle.includes("n") ? -dy : 0);
  const byWidth = handle === "e" || handle === "w" || (handle.length === 2 && w / start.width >= h / start.height);
  if (byWidth) { w = snap(w, free); h = w / ratio; } else { h = snap(h, free); w = h * ratio; }
  const right = start.x + start.width, bottom = start.y + start.height;
  const fromRight = handle.includes("w"), fromBottom = handle.includes("n");
  const fit = outside
    ? Math.min(1, (W * OUTSIDE_SCALE) / w, (H * OUTSIDE_SCALE) / h)
    : Math.min(1, (fromRight ? right : W - start.x) / w, (fromBottom ? bottom : H - start.y) / h);
  w *= fit;
  h *= fit;
  const grow = Math.max(1, MIN_W / w, MIN_H / h);
  w *= grow;
  h *= grow;
  return { x: fromRight ? right - w : start.x, y: fromBottom ? bottom - h : start.y, width: w, height: h };
}

// The same for a width or height typed in: the other follows, and the size is fitted inside
// the canvas.
function sizeKeepingRatio(layer, key, value) {
  const { width: W, height: H } = state.project.canvas;
  const ratio = layer.width / layer.height;
  let w = key === "width" ? value : value * ratio;
  let h = key === "height" ? value : value / ratio;
  const k = canGoOutside(layer) ? OUTSIDE_SCALE : 1;
  const fit = Math.min(1, (W * k) / w, (H * k) / h);
  w *= fit;
  h *= fit;
  const grow = Math.max(1, MIN_W / w, MIN_H / h);
  layer.width = w * grow;
  layer.height = h * grow;
}

function ratioText(layer) {
  return `${(layer.width / layer.height).toFixed(2)} : 1`;
}

// A web page layer shows a page by its address, as iCUE's own iFrame widget does.
function isWeb(layer) {
  return layer.url !== undefined;
}

function addWebLayer() {
  const url = (prompt("The web page's address (as in iCUE's iFrame widget):", "http://") || "").trim();
  if (!url) return;
  if (!webPageHost(url)) {
    status("The address should start with http:// or https://", true);
    return;
  }
  const { width: W, height: H } = state.project.canvas;
  const layer = {
    uid: uid(),
    id: layerIdFor("web", allIds()),
    url,
    x: 0, y: 0, width: Math.min(SLOTS.M.width, W), height: Math.min(SLOTS.M.height, H),
    opacity: 1,
    interactive: true,
    visible: true,
    keepRatio: true,
    settings: {}
  };
  clampLayer(layer);
  state.project.layers.push(layer);
  state.selected = layer.uid;
  saveProject();
  renderAll();
}

function addLayer(key) {
  const w = state.widgets.get(key);
  const { width: W, height: H } = state.project.canvas;
  const taken = allIds();
  const width = Math.min(SLOTS.M.width, W), height = Math.min(SLOTS.M.height, H);
  const right = state.project.layers.reduce((m, l) => Math.max(m, l.x + l.width), 0);
  const x = right + GRID + width <= W ? (right ? right + GRID : 0) : 0;
  const layer = {
    uid: uid(),
    id: layerIdFor(w.info.manifest.name, taken),
    widget: key,
    x, y: 0, width, height,
    opacity: 1,
    interactive: !!w.info.manifest.interactive,
    visible: true,
    keepRatio: true,
    settings: {}
  };
  clampLayer(layer);
  state.project.layers.push(layer);
  state.selected = layer.uid;
  saveProject();
  renderAll();
}

function moveLayer(layer, step) {
  const list = state.project.layers;
  const i = list.indexOf(layer), j = i + step;
  if (j < 0 || j >= list.length) return;
  list.splice(i, 1);
  list.splice(j, 0, layer);
  saveProject();
  renderAll();
}

function removeLayer(layer) {
  const f = findEntry(layer.uid);
  if (f && f.group) {
    f.group.members = f.group.members.filter((m) => m !== layer);
    if (!f.group.members.length) state.project.layers = state.project.layers.filter((e) => e !== f.group);
    else f.group.active = Math.min(f.group.active || 0, f.group.members.length - 1);
  } else {
    state.project.layers = state.project.layers.filter((l) => l !== layer);
  }
  if (state.selected === layer.uid) state.selected = null;
  saveProject();
  renderAll();
}

// ---- tab groups ----
// A tab group shares one place among layers (its tabs); a bar of buttons picks which one shows.
// Its members keep their own settings; their place is the group's, without the bar.

function makeGroup(layer) {
  const list = state.project.layers;
  const group = {
    kind: "tabs",
    uid: uid(),
    id: layerIdFor("tabs", allIds()),
    x: layer.x, y: layer.y, width: layer.width, height: layer.height,
    opacity: layer.opacity ?? 1,
    visible: true,
    outside: layer.outside === true,
    keepRatio: true,
    position: "top",
    align: "left",
    buttons: "text",
    active: 0,
    members: [layer]
  };
  list.splice(list.indexOf(layer), 1, group);
  state.selected = group.uid;
  saveProject();
  renderAll();
}

function joinGroup(layer, group) {
  state.project.layers = state.project.layers.filter((l) => l !== layer);
  group.members.push(layer);
  group.active = group.members.length - 1;
  state.selected = layer.uid;
  saveProject();
  renderAll();
}

// The layer leaves its group and stays where its tab showed, just in front of the group.
function leaveGroup(layer, group) {
  group.members = group.members.filter((m) => m !== layer);
  Object.assign(layer, ComposerTabs.contentRect(group));
  clampLayer(layer);
  const list = state.project.layers;
  list.splice(list.indexOf(group) + 1, 0, layer);
  if (!group.members.length) list.splice(list.indexOf(group), 1);
  else group.active = Math.min(group.active || 0, group.members.length - 1);
  state.selected = layer.uid;
  saveProject();
  renderAll();
}

function ungroup(group) {
  const rect = ComposerTabs.contentRect(group);
  const members = group.members.map((m) => {
    Object.assign(m, rect);
    clampLayer(m);
    return m;
  });
  const list = state.project.layers;
  list.splice(list.indexOf(group), 1, ...members);
  state.selected = null;
  saveProject();
  renderAll();
}

function moveMember(member, group, step) {
  const list = group.members;
  const i = list.indexOf(member), j = i + step;
  if (j < 0 || j >= list.length) return;
  const showing = list[group.active || 0];
  list.splice(i, 1);
  list.splice(j, 0, member);
  group.active = Math.max(0, list.indexOf(showing));
  saveProject();
  renderAll();
}

function tabLabel(layer) {
  const w = state.widgets.get(layer.widget);
  return String(layer.label || (isWeb(layer) ? "Web page" : w ? w.info.manifest.name : layer.id));
}

// A tab's icon for the editor's bar: a built-in one, or the widget's own (a web page: a globe).
function tabIcon(layer) {
  if (layer.icon && layer.icon !== "widget") return { name: layer.icon };
  if (isWeb(layer)) return { name: "globe" };
  const w = state.widgets.get(layer.widget);
  const own = w && w.info.manifest.preview_icon;
  return own && w.files.has(own) ? { src: vfsUrl(layer.widget, own) } : { name: "window" };
}

// ---- rendering ----

function renderAll() {
  renderBar();
  renderBackdropInfo();
  renderWidgets();
  renderLayerList();
  renderStage();
  renderInspector();
}

function renderBar() {
  const p = state.project;
  $("pName").value = p.name;
  $("pId").value = p.id;
  $("pAuthor").value = p.author;
  $("pVersion").value = p.version;
  const slot = Object.entries(SLOTS).find(([, s]) => s.width === p.canvas.width && s.height === p.canvas.height);
  $("pSlot").value = slot ? slot[0] : "L";
  for (const b of $("mode").children) b.classList.toggle("on", b.dataset.mode === state.mode);
}

function renderWidgets() {
  const list = $("widgetList");
  list.textContent = "";
  for (const w of state.widgets.values()) {
    const li = document.createElement("li");
    const used = state.project.layers.some((l) => l.widget === w.key);
    li.innerHTML = `<div class="grow"><div></div><div class="meta"></div></div>`;
    li.querySelector(".grow > div").textContent = w.info.manifest.name || w.key;
    li.querySelector(".meta").textContent = `${w.info.manifest.version || ""}  ${w.files.size} files`;
    const add = document.createElement("button");
    add.className = "small";
    add.textContent = "Add";
    add.onclick = () => addLayer(w.key);
    li.append(add);
    if (!used) {
      const del = document.createElement("button");
      del.className = "small danger";
      del.textContent = "\u00d7";
      del.title = "Remove from the editor";
      del.onclick = () => removeWidget(w.key);
      li.append(del);
    }
    list.append(li);
  }
  $("widgetHint").hidden = state.widgets.size > 0;
}

function renderLayerList() {
  const list = $("layerList");
  list.textContent = "";
  const button = (text, title, fn) => {
    const b = document.createElement("button");
    b.className = "small";
    b.textContent = text;
    b.title = title;
    b.onclick = (e) => { e.stopPropagation(); fn(); };
    return b;
  };
  const row = (item, label, metaText, opts) => {
    const li = document.createElement("li");
    li.classList.toggle("sel", item.uid === state.selected);
    li.classList.toggle("member", !!opts.member);
    li.classList.toggle("missing", !!opts.missing);
    li.classList.toggle("hidden-layer", item.visible === false);
    if (!opts.member) {
      const show = document.createElement("input");
      show.type = "checkbox";
      show.checked = item.visible !== false;
      show.title = "Show";
      show.onchange = () => { item.visible = show.checked; saveProject(); renderAll(); };
      li.append(show);
    }
    const name = document.createElement("div");
    name.className = "grow";
    name.textContent = label;
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = metaText;
    name.append(" ", meta);
    li.append(name, button("\u25b2", opts.member ? "Earlier tab" : "Bring forward", opts.up), button("\u25bc", opts.member ? "Later tab" : "Send backward", opts.down));
    li.onclick = (e) => { if (e.target === li || e.target === name || e.target === meta) select(item.uid); };
    list.append(li);
  };
  const layers = state.project.layers;
  for (let i = layers.length - 1; i >= 0; i--) {
    const entry = layers[i];
    if (isTabGroup(entry)) {
      row(entry, entry.id, `Tab group, ${entry.members.length} tabs`, { up: () => moveLayer(entry, 1), down: () => moveLayer(entry, -1) });
      for (const m of entry.members) {
        const w = state.widgets.get(m.widget);
        row(m, m.id, `tab "${tabLabel(m)}"`, { member: true, missing: !w && !isWeb(m), up: () => moveMember(m, entry, -1), down: () => moveMember(m, entry, 1) });
      }
      continue;
    }
    const w = state.widgets.get(entry.widget);
    row(entry, entry.id, isWeb(entry) ? `Web page ${webPageHost(entry.url)}` : w ? w.info.manifest.name : "widget not loaded", {
      missing: !w && !isWeb(entry), up: () => moveLayer(entry, 1), down: () => moveLayer(entry, -1)
    });
  }
}

function fitZoom() {
  const area = $("stageArea");
  const { width: W, height: H } = state.project.canvas;
  return Math.min((area.clientWidth - 48) / W, (area.clientHeight - 72) / H, 1);
}

function makeFrame(id) {
  const frame = document.createElement("iframe");
  frame.setAttribute("allow", "autoplay; encrypted-media; fullscreen; picture-in-picture");
  frame.addEventListener("load", () => {
    const current = allLayers(state.project).find((l) => l.uid === id);
    if (current) relay(current, "onICUEInitialized");
  });
  return frame;
}

function makeGrip() {
  const grip = document.createElement("div");
  grip.className = "grip";
  grip.innerHTML = '<span class="tag"></span>' + ["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((h) => `<i data-h="${h}"></i>`).join("");
  return grip;
}

function frameSrc(layer) {
  return isWeb(layer) ? webPageAddress(layer.url) : vfsUrl(layer.widget, "index.html") + "?layer=" + encodeURIComponent(layer.uid);
}

function renderStage() {
  const { width: W, height: H } = state.project.canvas;
  const zoom = fitZoom();
  state.zoom = zoom;
  $("stage").style.width = W * zoom + "px";
  $("stage").style.height = H * zoom + "px";
  const canvas = $("canvas");
  canvas.style.width = W + "px";
  canvas.style.height = H + "px";
  canvas.style.transform = `scale(${zoom})`;
  canvas.style.setProperty("--inv", String(1 / zoom));
  canvas.classList.toggle("try", state.mode === "try");

  const holder = $("layers");
  const alive = new Set(), aliveGroups = new Set();
  state.project.layers.forEach((entry, i) => {
    if (isTabGroup(entry)) {
      aliveGroups.add(entry.uid);
      renderGroup(entry, i, holder, alive);
      return;
    }
    const layer = entry;
    if (!state.widgets.get(layer.widget) && !isWeb(layer)) return;
    alive.add(layer.uid);
    let f = state.frames.get(layer.uid);
    const src = frameSrc(layer);
    if (!f || f.src !== src || f.parent !== "top") {
      if (f) f.el.remove();
      const el = document.createElement("div");
      el.className = "layer";
      el.dataset.uid = layer.uid;
      const frame = makeFrame(layer.uid);
      el.append(frame, makeGrip());
      holder.append(el);
      frame.src = src;
      f = { el, frame, src, parent: "top" };
      state.frames.set(layer.uid, f);
    }
    placeLayer(layer, f.el, i);
  });
  for (const [id, f] of state.frames) {
    if (!alive.has(id)) { f.el.remove(); state.frames.delete(id); }
  }
  for (const [id, g] of state.groupEls) {
    if (!aliveGroups.has(id)) { g.el.remove(); state.groupEls.delete(id); }
  }
  let empty = $("stage").querySelector(".empty");
  if (!state.project.layers.length) {
    if (!empty) {
      empty = document.createElement("div");
      empty.className = "empty";
      $("stage").append(empty);
    }
    empty.style.cssText = `left:0;right:0;top:${H * zoom / 2 - 10}px`;
    empty.textContent = state.widgets.size ? "Add a widget from the list on the left." : "Load a widget on the left (or drop a package or folder here).";
  } else if (empty) {
    empty.remove();
  }
}

// A tab group on the slot: its element holds the tabs' frames, the grip and the bar. In the
// preview, tapping a tab shows it (and selects it).
function renderGroup(group, index, holder, alive) {
  let g = state.groupEls.get(group.uid);
  if (!g) {
    const el = document.createElement("div");
    el.className = "layer group";
    el.dataset.uid = group.uid;
    const members = document.createElement("div");
    members.className = "members";
    el.append(members, makeGrip());
    holder.append(el);
    g = { el, members, bar: null };
    state.groupEls.set(group.uid, g);
  }
  if (g.bar) g.bar.remove();
  const local = { ...group, x: 0, y: 0 };
  g.bar = ComposerTabs.build(local, group.members.map((m) => ({ label: tabLabel(m), icon: tabIcon(m) })), (i) => {
    group.active = i;
    saveProject();
    select(group.members[i].uid);
    renderStage();
  });
  g.el.append(g.bar);
  for (const m of group.members) {
    if (!state.widgets.get(m.widget) && !isWeb(m)) continue;
    alive.add(m.uid);
    let f = state.frames.get(m.uid);
    const src = frameSrc(m);
    if (!f || f.src !== src || f.parent !== group.uid) {
      if (f) f.el.remove();
      const el = document.createElement("div");
      el.className = "member";
      const frame = makeFrame(m.uid);
      el.append(frame);
      g.members.append(el);
      frame.src = src;
      f = { el, frame, src, parent: group.uid };
      state.frames.set(m.uid, f);
    }
  }
  placeLayer(group, g.el, index);
}

// A frame fills its box, or, with fit "scale", is drawn at the layer's content size and zoomed
// to fit the box (keeping its proportions, centred), as in the composed widget.
function fitFrame(frame, layer, boxWidth, boxHeight) {
  const s = frame.style;
  const c = layer.fit === "scale" && layer.contentSize;
  if (!c) {
    s.left = s.top = "0";
    s.width = s.height = "100%";
    s.transform = "";
    return;
  }
  const z = Math.min(boxWidth / c.width, boxHeight / c.height);
  s.left = (boxWidth - c.width * z) / 2 + "px";
  s.top = (boxHeight - c.height * z) / 2 + "px";
  s.width = c.width + "px";
  s.height = c.height + "px";
  s.transformOrigin = "0 0";
  s.transform = `scale(${z})`;
}

// Where a tab group's bar and tabs go inside its element, and which tab shows.
function placeGroupInside(group, g) {
  const local = { ...group, x: 0, y: 0 };
  const put = (st, r) => { st.left = r.x + "px"; st.top = r.y + "px"; st.width = r.width + "px"; st.height = r.height + "px"; };
  const content = ComposerTabs.contentRect(local);
  const active = Math.max(0, Math.min(group.members.length - 1, group.active || 0));
  group.members.forEach((m, i) => {
    const f = state.frames.get(m.uid);
    if (!f || f.parent !== group.uid) return;
    put(f.el.style, content);
    f.el.style.visibility = i === active ? "visible" : "hidden";
    fitFrame(f.frame, m, content.width, content.height);
  });
  if (g.bar) {
    put(g.bar.style, ComposerTabs.barRect(local));
    g.bar.style.setProperty("--k", "1");
    ComposerTabs.setActive(g.bar, active);
  }
}

function placeLayer(layer, el, index) {
  const s = el.style;
  s.left = layer.x + "px";
  s.top = layer.y + "px";
  s.width = layer.width + "px";
  s.height = layer.height + "px";
  s.opacity = String(layer.opacity ?? 1);
  s.zIndex = String(index + 1);
  s.display = layer.visible === false ? "none" : "";
  const top = selectedTop();
  el.classList.toggle("sel", !!top && top.uid === layer.uid);
  el.querySelector(".tag").textContent = `${layer.id}${isTabGroup(layer) ? " (tabs)" : ""}  ${layer.width} x ${layer.height}`;
  if (isTabGroup(layer)) {
    const g = state.groupEls.get(layer.uid);
    if (g) placeGroupInside(layer, g);
  } else {
    const f = state.frames.get(layer.uid);
    if (f) fitFrame(f.frame, layer, layer.width, layer.height);
  }
}

function select(id) {
  state.selected = id;
  renderLayerList();
  const top = selectedTop();
  for (const el of $("layers").querySelectorAll(":scope > .layer")) el.classList.toggle("sel", !!top && el.dataset.uid === top.uid);
  renderInspector();
}

function field(label, control, wide = false) {
  const row = document.createElement("div");
  row.className = wide ? "field wide" : "field";
  const name = document.createElement("span");
  name.textContent = label;
  row.append(name, control);
  return row;
}

function selectControl(options, value, onChange) {
  const sel = document.createElement("select");
  for (const [v, text] of options) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = text;
    sel.append(o);
  }
  sel.value = value;
  sel.onchange = () => onChange(sel.value);
  return sel;
}

function idControl(entry) {
  const id = document.createElement("input");
  id.type = "text";
  id.value = entry.id;
  id.spellcheck = false;
  id.title = "Used in the names of the layer's settings: lowercase letters and digits";
  id.onchange = () => {
    const v = id.value.trim().toLowerCase();
    const taken = allIds();
    taken.delete(entry.id);
    if (!/^[a-z][a-z0-9]{0,23}$/.test(v) || v === "composer" || taken.has(v)) {
      status("The id should be lowercase letters and digits, start with a letter, and be unique.", true);
      id.value = entry.id;
      return;
    }
    entry.id = v;
    saveProject();
    renderLayerList();
    renderStage();
  };
  return id;
}

// Place, size, ratio, opacity and "Allow outside": for a layer or a tab group on the slot.
function placeControls(box, layer) {
  const xywh = document.createElement("div");
  xywh.className = "xywh";
  for (const key of ["x", "y", "width", "height"]) {
    const label = document.createElement("label");
    label.textContent = key === "width" ? "W" : key === "height" ? "H" : key.toUpperCase();
    const input = document.createElement("input");
    input.type = "number";
    input.step = "1";
    input.value = layer[key];
    input.dataset.key = key;
    input.onchange = () => {
      const value = Number(input.value) || 0;
      if (keepsRatio(layer) && (key === "width" || key === "height") && value > 0) sizeKeepingRatio(layer, key, value);
      else layer[key] = value;
      clampLayer(layer);
      saveProject();
      renderStage();
      renderInspector();
    };
    label.append(input);
    xywh.append(label);
  }
  box.append(field("Place", xywh, true));

  const presets = document.createElement("div");
  presets.className = "row";
  const preset = (label, fn) => {
    const b = document.createElement("button");
    b.className = "small";
    b.textContent = label;
    b.onclick = () => { fn(); clampLayer(layer); saveProject(); renderStage(); renderInspector(); };
    presets.append(b);
  };
  const { width: W, height: H } = state.project.canvas;
  preset("S", () => Object.assign(layer, SLOTS.S));
  preset("M", () => Object.assign(layer, SLOTS.M));
  preset("L", () => Object.assign(layer, SLOTS.L));
  preset("Fill", () => Object.assign(layer, { x: 0, y: 0, width: W, height: H }));
  preset("\u21e4", () => { layer.x = 0; });
  preset("\u2194", () => { layer.x = (W - layer.width) / 2; });
  preset("\u21e5", () => { layer.x = W - layer.width; });
  box.append(field("Size, align", presets, true));

  const ratioRow = document.createElement("div");
  ratioRow.className = "row";
  const ratio = document.createElement("input");
  ratio.type = "checkbox";
  ratio.checked = keepsRatio(layer);
  ratio.onchange = () => { layer.keepRatio = ratio.checked; saveProject(); };
  const ratioNow = document.createElement("span");
  ratioNow.className = "note ratio-now";
  ratioNow.textContent = ratioText(layer);
  ratioRow.append(ratio, ratioNow);
  box.append(field("Keep ratio", ratioRow));
  const howTo = document.createElement("p");
  howTo.className = "note";
  howTo.textContent = "Drag a corner or a side to resize. Hold Shift to do the other way with the ratio, Alt to place without snapping.";
  box.append(howTo);

  const opacity = document.createElement("input");
  opacity.type = "range";
  opacity.min = "0";
  opacity.max = "100";
  opacity.value = String(Math.round((layer.opacity ?? 1) * 100));
  opacity.oninput = () => { layer.opacity = Number(opacity.value) / 100; saveProject(); renderStage(); };
  box.append(field("Opacity", opacity));

  const outside = document.createElement("input");
  outside.type = "checkbox";
  outside.checked = canGoOutside(layer);
  outside.title = "On: it can stick out of the slot (the part outside is not shown), to show only a part of it";
  outside.onchange = () => {
    layer.outside = outside.checked;
    clampLayer(layer); // turning it off brings it back inside
    saveProject();
    renderStage();
    renderInspector();
  };
  box.append(field("Allow outside", outside));
}

function renderInspector() {
  const box = $("inspector");
  box.textContent = "";
  const found = findEntry(state.selected);
  if (!found) {
    box.innerHTML = '<h2>Layer</h2><p class="note">Select a layer on the slot or in the list.</p>';
    return;
  }
  if (isTabGroup(found.item)) {
    renderGroupInspector(box, found.item);
    return;
  }
  const layer = found.item, group = found.group;
  const w = state.widgets.get(layer.widget);
  const h2 = document.createElement("h2");
  h2.textContent = isWeb(layer) ? "Web page" : w ? w.info.manifest.name : "Layer";
  box.append(h2);

  if (group) {
    const note = document.createElement("p");
    note.className = "note";
    note.textContent = `A tab of the tab group "${group.id}": it takes the group's place.`;
    box.append(note);
    const label = document.createElement("input");
    label.type = "text";
    label.value = layer.label || "";
    label.placeholder = tabLabel({ ...layer, label: "" });
    label.onchange = () => { layer.label = label.value.trim(); saveProject(); renderLayerList(); renderStage(); };
    box.append(field("Tab label", label));
    const icons = [["widget", isWeb(layer) ? "Globe (web page)" : "The widget's own"], ...ComposerTabs.icons.map((n) => [n, n[0].toUpperCase() + n.slice(1)])];
    box.append(field("Tab icon", selectControl(icons, layer.icon || "widget", (v) => { layer.icon = v; saveProject(); renderStage(); })));
  }

  if (isWeb(layer)) {
    const url = document.createElement("input");
    url.type = "text";
    url.value = layer.url;
    url.spellcheck = false;
    url.onchange = () => {
      const v = url.value.trim();
      if (!webPageHost(v)) {
        status("The address should start with http:// or https://", true);
        url.value = layer.url;
        return;
      }
      layer.url = v;
      saveProject();
      renderLayerList();
      renderStage();
    };
    box.append(field("Address", url));
    const note = document.createElement("p");
    note.className = "note";
    note.textContent = youtubeVideo(layer.url)
      ? "YouTube: played through a small page on this project's GitHub Pages, as iCUE's pages cannot show YouTube's player themselves (Error 153). YouTube's hosts are added to the widget's permissions."
      : isYoutubeAddress(layer.url)
        ? "YouTube's site itself (its top page, search, channels) cannot be shown in another page; only its player can. Paste the address of a video, a live stream or a playlist (Share, then Copy, on YouTube)."
        : "If the page stays blank here, the site does not let other pages show it. The address's host is added to the widget's permissions.";
    box.append(note);
  }

  box.append(field("Layer id", idControl(layer)));
  if (!group) placeControls(box, layer);

  const taps = document.createElement("input");
  taps.type = "checkbox";
  taps.checked = !!layer.interactive;
  taps.title = "Off: taps go through to the layers behind";
  taps.onchange = () => { layer.interactive = taps.checked; saveProject(); };
  box.append(field("Takes taps", taps));

  contentControls(box, layer, group);

  // tabs: make this layer a tab group, put it in one, or take it out of its group
  const tabs = document.createElement("div");
  tabs.className = "row";
  if (group) {
    const leave = document.createElement("button");
    leave.textContent = "Leave the tab group";
    leave.onclick = () => leaveGroup(layer, group);
    tabs.append(leave);
  } else {
    const make = document.createElement("button");
    make.textContent = "Make a tab group";
    make.title = "This layer becomes the first tab of a new tab group, in its place";
    make.onclick = () => makeGroup(layer);
    tabs.append(make);
    const groups = state.project.layers.filter(isTabGroup);
    if (groups.length) {
      tabs.append(selectControl([["", "Add to tab group..."], ...groups.map((g) => [g.uid, g.id])], "", (v) => {
        const g = groups.find((x) => x.uid === v);
        if (g) joinGroup(layer, g);
      }));
    }
  }
  box.append(field("Tabs", tabs, true));

  const remove = document.createElement("button");
  remove.className = "danger";
  remove.textContent = "Remove layer";
  remove.onclick = () => removeLayer(layer);
  box.append(field("", remove));

  if (w) renderSettings(box, layer, w);
}

// How the layer's content meets its box: laid out at the box's size (Resize), or drawn at a set
// size and zoomed to fit (Scale). Scale starts from the box's size now, so nothing moves at first.
function contentControls(box, layer, group) {
  const boxSize = () => (group ? ComposerTabs.contentRect(group) : layer);
  const apply = () => { saveProject(); renderStage(); renderInspector(); };
  box.append(field("Content", selectControl([["resize", "Resize to fit (lay out again)"], ["scale", "Scale to fit (zoom)"]], layer.fit === "scale" ? "scale" : "resize", (v) => {
    if (v === "scale") {
      const b = boxSize();
      layer.fit = "scale";
      layer.contentSize = layer.contentSize || { width: Math.round(b.width), height: Math.round(b.height) };
    } else {
      delete layer.fit;
    }
    apply();
  })));
  if (layer.fit !== "scale") return;
  const size = document.createElement("div");
  size.className = "row";
  for (const key of ["width", "height"]) {
    const input = document.createElement("input");
    input.type = "number";
    input.min = "100";
    input.max = "8000";
    input.value = layer.contentSize[key];
    input.style.width = "76px";
    input.title = key === "width" ? "Content width" : "Content height";
    input.onchange = () => {
      layer.contentSize[key] = Math.max(100, Math.min(8000, Math.round(Number(input.value) || 0)));
      apply();
    };
    size.append(input);
    if (key === "width") size.append("x");
  }
  const now = document.createElement("button");
  now.className = "small";
  now.textContent = "Box size";
  now.title = "Use the box's size now (zoom 100%)";
  now.onclick = () => { const b = boxSize(); layer.contentSize = { width: Math.round(b.width), height: Math.round(b.height) }; apply(); };
  size.append(now);
  box.append(field("Content size", size, true));
  const b = boxSize();
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = `The ${group ? "tab" : "layer"} is drawn at this size and zoomed to fit its box: now ${Math.round(Math.min(b.width / layer.contentSize.width, b.height / layer.contentSize.height) * 100)}%. A bigger size shows more of it, smaller.`;
  box.append(note);
}

function renderGroupInspector(box, group) {
  const h2 = document.createElement("h2");
  h2.textContent = "Tab group";
  box.append(h2);
  box.append(field("Group id", idControl(group)));
  placeControls(box, group);

  const h = document.createElement("h2");
  h.textContent = "Tab bar";
  box.append(h);
  const change = (key) => (v) => { group[key] = v; saveProject(); renderStage(); };
  box.append(field("Place", selectControl([["top", "Top"], ["bottom", "Bottom"], ["side", "Side (a column)"]], group.position || "top", change("position"))));
  box.append(field("Align", selectControl([["left", "Left"], ["right", "Right"]], group.align || "left", change("align"))));
  box.append(field("Buttons", selectControl([["text", "Text"], ["icon", "Icon"], ["both", "Icon and text"], ["dots", "Dots"]], group.buttons || "text", change("buttons"))));
  box.append(field("Starts on", selectControl(group.members.map((m, i) => [String(i), tabLabel(m)]), String(group.active || 0), (v) => {
    group.active = Number(v);
    saveProject();
    renderStage();
  })));
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = "Tap a tab on the slot to see it. Add more tabs from a layer's own settings (\"Add to tab group\"); set each tab's label and icon there. In iCUE, the tab last picked comes back when iCUE starts again.";
  box.append(note);

  const actions = document.createElement("div");
  actions.className = "row";
  const un = document.createElement("button");
  un.textContent = "Ungroup";
  un.title = "The tabs become layers again, in the group's place";
  un.onclick = () => ungroup(group);
  const remove = document.createElement("button");
  remove.className = "danger";
  remove.textContent = "Remove group";
  remove.onclick = () => { if (confirm(`Remove the tab group "${group.id}" and its ${group.members.length} tabs?`)) removeLayer(group); };
  actions.append(un, remove);
  box.append(field("", actions, true));
}

function renderSettings(box, layer, w) {
  const h = document.createElement("h2");
  h.textContent = "Starting settings";
  box.append(h);
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = "What the layer starts with in the composed widget. They can still be changed in iCUE's settings.";
  box.append(note);
  if (!w.info.properties.length) {
    const none = document.createElement("p");
    none.className = "note";
    none.textContent = "This widget has no settings.";
    box.append(none);
    return;
  }
  const values = layerValues(layer);
  for (const p of w.info.properties) {
    const label = evaluate(p.label) ?? p.name;
    const current = values[p.name];
    const changed = (value) => {
      layer.settings = layer.settings || {};
      layer.settings[p.name] = toExpression(value);
      saveProject();
      relay(layer, "onDataUpdated");
      renderInspector();
    };
    let control = null;
    if (p.type === "switch") {
      control = document.createElement("input");
      control.type = "checkbox";
      control.checked = current === true || current === "true";
      control.onchange = () => changed(control.checked);
    } else if (p.type === "combobox" || p.type === "tab-buttons") {
      const options = evaluate(p.values);
      if (Array.isArray(options)) {
        control = document.createElement("select");
        for (const o of options) {
          const opt = document.createElement("option");
          opt.value = String(o.key);
          opt.textContent = String(o.value ?? o.key);
          control.append(opt);
        }
        control.value = String(current ?? "");
        control.onchange = () => changed(control.value);
      }
    } else if (p.type === "slider") {
      control = document.createElement("input");
      control.type = "range";
      control.min = attr(p.tag, "data-min") ?? "0";
      control.max = attr(p.tag, "data-max") ?? "100";
      control.step = attr(p.tag, "data-step") ?? "1";
      control.value = String(current ?? control.min);
      control.title = control.value;
      control.onchange = () => changed(Number(control.value));
    } else if (p.type === "textfield") {
      control = document.createElement("input");
      control.type = "text";
      control.value = String(current ?? "");
      control.onchange = () => changed(control.value);
    }
    if (!control) {
      control = document.createElement("span");
      control.className = "note";
      control.textContent = "set in iCUE";
    }
    const row = field(String(label), control);
    if (layer.settings && Object.prototype.hasOwnProperty.call(layer.settings, p.name)) {
      const reset = document.createElement("span");
      reset.className = "setting-reset";
      reset.textContent = "reset";
      reset.onclick = () => { delete layer.settings[p.name]; saveProject(); relay(layer, "onDataUpdated"); renderInspector(); };
      row.firstChild.append(reset);
    }
    box.append(row);
  }
}

// ---- moving and resizing on the slot ----

let drag = null;

function onPointerDown(e) {
  if (state.mode !== "edit" || e.target.closest(".ctab")) return; // a tab's own button picks the tab
  const el = e.target.closest(".layer");
  if (!el) { select(null); return; }
  const layer = state.project.layers.find((l) => l.uid === el.dataset.uid);
  if (!layer) return;
  const top = selectedTop();
  if (!top || top.uid !== layer.uid) select(layer.uid);
  drag = { layer, handle: e.target.dataset.h || "", sx: e.clientX, sy: e.clientY, start: { x: layer.x, y: layer.y, width: layer.width, height: layer.height } };
  try { $("canvas").setPointerCapture(e.pointerId); } catch (err) { /* not a live pointer */ }
  e.preventDefault();
}

function onPointerMove(e) {
  if (!drag) return;
  const { layer, handle, start } = drag;
  const dx = (e.clientX - drag.sx) / state.zoom, dy = (e.clientY - drag.sy) / state.zoom;
  const free = e.altKey;
  const { width: W, height: H } = state.project.canvas;
  if (!handle) {
    layer.x = snap(start.x + dx, free);
    layer.y = snap(start.y + dy, free);
  } else if (keepsRatio(layer) !== e.shiftKey) {
    Object.assign(layer, resizeKeepingRatio(start, handle, dx, dy, free, canGoOutside(layer)));
  } else {
    let left = start.x, top = start.y, right = start.x + start.width, bottom = start.y + start.height;
    const out = canGoOutside(layer);
    const minX = out ? -Infinity : 0, maxX = out ? Infinity : W, minY = out ? -Infinity : 0, maxY = out ? Infinity : H;
    if (handle.includes("w")) left = Math.min(right - MIN_W, Math.max(minX, snap(start.x + dx, free)));
    if (handle.includes("e")) right = Math.max(left + MIN_W, Math.min(maxX, snap(start.x + start.width + dx, free)));
    if (handle.includes("n")) top = Math.min(bottom - MIN_H, Math.max(minY, snap(start.y + dy, free)));
    if (handle.includes("s")) bottom = Math.max(top + MIN_H, Math.min(maxY, snap(start.y + start.height + dy, free)));
    Object.assign(layer, { x: left, y: top, width: right - left, height: bottom - top });
  }
  clampLayer(layer);
  const entry = isTabGroup(layer) ? state.groupEls.get(layer.uid) : state.frames.get(layer.uid);
  if (entry) placeLayer(layer, entry.el, state.project.layers.indexOf(layer));
  for (const input of $("inspector").querySelectorAll(".xywh input")) input.value = layer[input.dataset.key];
  const now = $("inspector").querySelector(".ratio-now");
  if (now) now.textContent = ratioText(layer);
}

function onPointerUp() {
  if (!drag) return;
  drag = null;
  saveProject();
}

function onKey(e) {
  if (state.mode !== "edit" || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
  const layer = selectedTop();
  if (!layer) return;
  const step = e.shiftKey ? GRID : 1;
  const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  if (!moves[e.key]) return;
  layer.x += moves[e.key][0];
  layer.y += moves[e.key][1];
  clampLayer(layer);
  saveProject();
  renderStage();
  renderInspector();
  e.preventDefault();
}

// ---- project files and export ----

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function slug() {
  return (state.project.id.split(".").pop() || "composed").replace(/[^a-z0-9-]/gi, "") || "composed";
}

function forFile(project) {
  const strip = ({ uid: _uid, ...rest }) => rest;
  return { ...project, layers: project.layers.map((e) => (isTabGroup(e) ? { ...strip(e), members: e.members.map(strip) } : strip(e))) };
}

async function exportPackage() {
  try {
    const runtime = new Map();
    for (const name of RUNTIME_FILES) {
      const res = await fetch(new URL("../runtime/" + name, location.href));
      if (!res.ok) throw new Error(`could not read the runtime file ${name}`);
      runtime.set(name, new Uint8Array(await res.arrayBuffer()));
    }
    const widgets = new Map([...state.widgets].map(([key, w]) => [key, w.files]));
    // a background iCUE's widgets cannot play (an mp4) is only shown here
    const bg = state.background;
    const background = bg && backgroundKind(bg.name) && state.project.backgroundExport !== false ? bg : null;
    const { files, warnings } = compose(forFile(state.project), widgets, runtime, background);
    download(new Blob([writeZip(files)], { type: "application/zip" }), `${slug()}.icuewidget`);
    status([`Exported ${slug()}.icuewidget (${files.size} files). Import it into iCUE and place it on a ${$("pSlot").value} slot.`, ...warnings].join("\n"));
  } catch (e) {
    status("Cannot export: " + e.message, true);
  }
}

function setProject(project) {
  state.project = project;
  for (const e of project.layers) {
    e.uid = e.uid || uid();
    if (isTabGroup(e)) {
      e.members = e.members || [];
      for (const m of e.members) {
        m.uid = m.uid || uid();
        m.settings = m.settings || {};
      }
    } else {
      e.settings = e.settings || {};
    }
  }
  state.selected = null;
  saveProject();
  renderAll();
}

async function openProject(file) {
  try {
    const p = JSON.parse(await file.text());
    if (!p || !p.canvas || !Array.isArray(p.layers)) throw new Error("not a Widget Composer project");
    setProject({ ...newProject(), ...p });
    const missing = allLayers(p).filter((l) => l.url === undefined && !state.widgets.has(l.widget));
    status(missing.length ? `Opened. Load these widgets too: ${[...new Set(missing.map((l) => l.widget))].join(", ")}` : "Opened.", missing.length > 0);
  } catch (e) {
    status("Cannot open: " + e.message, true);
  }
}

// ---- background ----
// An image or video behind every layer. It is kept in IndexedDB (like the widgets, it stays when a
// new layout is started) and put in the package unless "Put it in the package" is off (a setting
// of the layout).

function showBackdrop() {
  const box = $("backdrop");
  for (const old of box.querySelectorAll("img, video")) URL.revokeObjectURL(old.src);
  box.textContent = "";
  const bg = state.background;
  if (!bg) return;
  const url = URL.createObjectURL(new Blob([bg.bytes], { type: bg.type || "" }));
  let el;
  if (backgroundKind(bg.name) === "video" || /^video\//.test(bg.type || "")) {
    el = document.createElement("video");
    Object.assign(el, { src: url, autoplay: true, loop: true, muted: true, playsInline: true });
  } else {
    el = document.createElement("img");
    el.src = url;
  }
  box.append(el);
}

function renderBackdropInfo() {
  const bg = state.background;
  const usable = !bg || !!backgroundKind(bg.name);
  $("backdropInfo").textContent = bg ? `${bg.name} (${(bg.bytes.length / 1048576).toFixed(1)} MB)${usable ? "" : ": shown here only, not packaged (iCUE's widgets play only WebM video, VP8 or VP9)"}` : "None";
  $("backdropExport").checked = state.project.backgroundExport !== false;
  $("backdropExport").disabled = !bg || !usable;
}

async function setBackdrop(file) {
  if (file && !/^(image|video)\//.test(file.type) && !backgroundKind(file.name)) {
    status(`${file.name}: use ${BACKGROUND_HELP}`, true);
    return;
  }
  state.background = file ? { name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) } : null;
  await store("kv", "readwrite", (s) => (state.background ? s.put(state.background, "background") : s.delete("background"))).catch(() => {
    status("The background is shown, but the browser could not keep it (too large?).", true);
  });
  showBackdrop();
  renderBackdropInfo();
}

// ---- start ----

function wire() {
  $("pName").onchange = () => { state.project.name = $("pName").value.trim(); saveProject(); };
  $("pId").onchange = () => { state.project.id = $("pId").value.trim(); saveProject(); };
  $("pAuthor").onchange = () => { state.project.author = $("pAuthor").value.trim(); saveProject(); };
  $("pVersion").onchange = () => { state.project.version = $("pVersion").value.trim(); saveProject(); };
  $("pSlot").onchange = () => {
    state.project.canvas = { ...SLOTS[$("pSlot").value] };
    state.project.layers.forEach(clampLayer);
    saveProject();
    renderAll();
  };
  for (const b of $("mode").children) b.onclick = () => { state.mode = b.dataset.mode; renderBar(); renderStage(); };
  $("projectNew").onclick = () => { if (confirm("Start a new layout? The loaded widgets stay.")) setProject(newProject()); };
  $("projectOpen").onclick = () => $("projectInput").click();
  $("projectInput").onchange = (e) => { if (e.target.files[0]) openProject(e.target.files[0]); e.target.value = ""; };
  $("projectSave").onclick = () => download(new Blob([JSON.stringify(forFile(state.project), null, 2) + "\n"], { type: "application/json" }), `${slug()}.composer.json`);
  $("export").onclick = exportPackage;
  $("loadPackage").onclick = () => $("packageInput").click();
  $("packageInput").onchange = async (e) => { await loadPackages([...e.target.files]); e.target.value = ""; };
  $("loadFolder").onclick = () => $("folderInput").click();
  $("addWeb").onclick = addWebLayer;
  $("folderInput").onchange = async (e) => {
    try { await loadFromFolderFiles([...e.target.files]); } catch (err) { status(err.message, true); }
    e.target.value = "";
  };
  $("loadBackdrop").onclick = () => $("backdropInput").click();
  $("backdropInput").onchange = (e) => { setBackdrop(e.target.files[0]); e.target.value = ""; };
  $("clearBackdrop").onclick = () => setBackdrop(null);
  $("backdropExport").onchange = () => { state.project.backgroundExport = $("backdropExport").checked; saveProject(); };
  const canvas = $("canvas");
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  document.addEventListener("keydown", onKey);
  window.addEventListener("resize", () => renderStage());
  const area = $("stageArea");
  document.addEventListener("dragover", (e) => { e.preventDefault(); area.classList.add("dropping"); });
  document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) area.classList.remove("dropping"); });
  document.addEventListener("drop", onDrop);
}

async function start() {
  wire();
  if (!("serviceWorker" in navigator) || !window.caches) {
    status("Open this page from a web server (http://localhost or https), not as a file: the previews need a service worker.", true);
    renderAll();
    return;
  }
  await navigator.serviceWorker.register("sw.js");
  await navigator.serviceWorker.ready;
  try {
    for (const saved of (await store("widgets", "readonly", (s) => s.getAll())) || []) {
      await addWidget(new Map(saved.files), false);
    }
    const project = await store("kv", "readonly", (s) => s.get("project"));
    if (project) setProject({ ...newProject(), ...project });
    const background = await store("kv", "readonly", (s) => s.get("background"));
    if (background && background.bytes) {
      state.background = background;
      showBackdrop();
    }
  } catch (e) {
    console.warn("could not restore the last session", e);
  }
  renderAll();
}

start();

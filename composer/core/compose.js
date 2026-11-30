// Composer core: reads iCUE widgets and composes several of them into one widget, each in an
// iframe at its own place on the slot. Used by the editor (in the browser) and by cli.mjs (Node).
//
// A widget here is a Map of path -> Uint8Array (its package or folder). Nothing in a widget's own
// files is changed; they are copied into layers/<id>/. What the composed widget adds:
//   - index.html: every layer's settings, renamed "<id>__<name>" so that layers never clash
//     (two copies of the same widget can sit side by side), the settings groups (titled
//     "<widget> - <group>"), and an iframe per layer,
//   - composer/runtime.js: places the iframes and relays iCUE's data and events to the layers
//     under their own names (iCUE calls only the top page's icueEvents, see runtime.js),
//   - web page layers: an iframe showing a page by its address, as iCUE's own iFrame widget does
//     (the page's host is added to the manifest's permissions),
//   - tab groups: layers sharing one place, with a bar of buttons (composer/tabs.js) that picks
//     which one shows; the ones not showing keep running,
//   - a background behind all layers: an image or video packaged with the widget
//     (composer/background.<ext>), which the "Background" setting (iCUE's media picker, as the
//     standard widgets have) can replace,
//   - manifest.json and translation.json merged from the layers.
//
// Layout (the project): { id, name, author, version, description, canvas: { width, height },
//   layers: [{ id, widget, x, y, width, height, opacity, interactive, visible, settings }] },
//   front last. settings: { name: JS expression } replaces a setting's starting value. A web page
//   layer has url (http or https) instead of widget. A layer with fit "scale" and contentSize
//   { width, height } is drawn at that size and zoomed to fit its place, instead of being laid out
//   at its place's size. A tab group is an entry
//   { kind: "tabs", id, x, y, width, height, opacity, visible, position, align, buttons, active,
//   members: [layer with label and icon] }, its members being layers placed by the group.

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export const SLOTS = {
  S: { width: 840, height: 344 },
  M: { width: 840, height: 696 },
  L: { width: 1688, height: 696 },
  XL: { width: 2536, height: 696 }
};

const META_RE = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const GROUPS_RE = /<script[^>]*id=["']x-icue-groups["'][^>]*>([\s\S]*?)<\/script>/i;
const LAYER_ID_RE = /^[a-z][a-z0-9]{0,23}$/;

// The composed widget's own setting: the background, chosen with iCUE's media picker. "composer"
// is not a layer id, so the name never clashes with a layer's settings.
const BACKGROUND_SETTING = "composer__background";
const BACKGROUND_KEY = "Composer Background";
// iCUE's widgets play video only in VP8 or VP9 (its media picker says so, and an H.264 mp4 does not
// play in a widget, while iCUE's own screen background does play it). So a packaged video must
// be WebM.
const BACKGROUND_TYPES = {
  webm: "video",
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", bmp: "image"
};
export const BACKGROUND_HELP = "an image (png, jpg, gif, webp, bmp) or a WebM video (VP8 or VP9; iCUE's widgets cannot play an H.264 mp4, so convert it to WebM first)";

// The host of a web page layer's address, or "" when it is not an http(s) address.
export function webPageHost(url) {
  try {
    const u = new URL(String(url || ""));
    return u.protocol === "http:" || u.protocol === "https:" ? u.hostname : "";
  } catch (e) {
    return "";
  }
}

// The manifest's "url" permission a web page layer needs. iCUE's docs want the port (in its own
// field) for this computer's own addresses (localhost, 127.x.x.x, ::1); other hosts go without.
function webPagePermission(url) {
  const u = new URL(url);
  const loopback = u.hostname === "localhost" || /^127\./.test(u.hostname) || u.hostname === "[::1]";
  if (!loopback) return { type: "url", domain: u.hostname };
  return { type: "url", domain: u.hostname, port: Number(u.port || (u.protocol === "https:" ? 443 : 80)) };
}

// YouTube. Its player refuses to play on a page that cannot say where it is ("Error 153"), and
// iCUE's widgets are pages from file://, which say nothing; its watch pages may not be shown in
// other pages at all. So a YouTube address is played through a small page on this project's
// GitHub Pages (composer/youtube/), which puts YouTube's player on itself. The player's own hosts
// go into the permissions too, in case iCUE holds a page's frames to them.
export const YOUTUBE_RELAY = "https://imyslx.github.io/widget-composer/composer/youtube/";
const YOUTUBE_HOSTS = /^((www|m|music)\.)?youtube\.com$|^(www\.)?youtube-nocookie\.com$|^youtu\.be$/;
const YOUTUBE_DOMAINS = ["youtube.com", "ytimg.com", "googlevideo.com", "ggpht.com", "gstatic.com"];

// "90", "90s", "1m30s" or "1h2m3s" as seconds (0 when it is none of these)
function seconds(text) {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(String(text || "").trim());
  return m && text ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : 0;
}

// Whether an address is on YouTube's site at all (a video or not).
export function isYoutubeAddress(url) {
  try {
    return YOUTUBE_HOSTS.test(new URL(String(url || "")).hostname.toLowerCase());
  } catch (e) {
    return false;
  }
}

// The video, playlist and start of a YouTube address ({ v, list, start }), or null when the address
// is not YouTube's. Watch pages, youtu.be, shorts, live, embed and playlist addresses all work.
export function youtubeVideo(url) {
  let u;
  try {
    u = new URL(String(url || ""));
  } catch (e) {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.test(host)) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  let v = "";
  if (host === "youtu.be") v = parts[0] || "";
  else if (parts[0] === "watch") v = u.searchParams.get("v") || "";
  else if (["shorts", "live", "embed", "v"].includes(parts[0])) v = parts[1] || "";
  const list = u.searchParams.get("list") || "";
  const hasVideo = /^[A-Za-z0-9_-]{11}$/.test(v);
  const hasList = /^[A-Za-z0-9_-]{2,80}$/.test(list);
  if (!hasVideo && !hasList) return null;
  return { v: hasVideo ? v : "", list: hasList ? list : "", start: seconds(u.searchParams.get("t") || u.searchParams.get("start")) };
}

// The address a web page layer's iframe opens: the YouTube relay for a YouTube address, else the
// address as given.
export function webPageAddress(url) {
  const yt = youtubeVideo(url);
  if (!yt) return url;
  const params = new URLSearchParams();
  if (yt.v) params.set("v", yt.v);
  if (yt.list) params.set("list", yt.list);
  if (yt.start) params.set("start", String(yt.start));
  return YOUTUBE_RELAY + "?" + params.toString();
}

// What the composer needs from a web page layer, in the shape readWidget gives for a widget.
function webPageInfo(layer) {
  const permissions = youtubeVideo(layer.url)
    ? [webPagePermission(YOUTUBE_RELAY), ...YOUTUBE_DOMAINS.map((domain) => ({ type: "url", domain }))]
    : [webPagePermission(layer.url)];
  return {
    files: new Map(),
    manifest: { name: "Web Page", interactive: true, permissions },
    properties: [],
    groups: [],
    translation: {}
  };
}

// A tab group (see the layout above), and every layer of a project with the groups' members in
// their place, front last.
export function isTabGroup(entry) {
  return !!entry && entry.kind === "tabs";
}

export function allLayers(project) {
  return project.layers.flatMap((e) => (isTabGroup(e) ? e.members || [] : [e]));
}

export const TAB_POSITIONS = ["top", "bottom", "side"];
export const TAB_ALIGNS = ["left", "right"];
export const TAB_BUTTONS = ["text", "icon", "both", "dots"];

// The kind of a background file ("video" or "image") from its name, or "" when not supported.
export function backgroundKind(name) {
  return BACKGROUND_TYPES[String(name || "").split(".").pop().toLowerCase()] || "";
}

function text(bytes) {
  return decoder.decode(bytes);
}

// An attribute of an HTML tag, as written (entities are not decoded).
export function attr(tag, name) {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
  return m ? (m[2] ?? m[3]) : undefined;
}

// "tr('Clock')" -> { key: "Clock", tr: true }; "'Clock'" -> { key: "Clock", tr: false }
function parseTitle(title) {
  const t = String(title || "").trim();
  let m = /^tr\(\s*'([^']*)'\s*\)$/.exec(t) || /^tr\(\s*"([^"]*)"\s*\)$/.exec(t);
  if (m) return { key: m[1], tr: true };
  m = /^'([^']*)'$/.exec(t) || /^"([^"]*)"$/.exec(t);
  return { key: m ? m[1] : t, tr: false };
}

// Reads what the composer needs from a widget's files. Throws if it is not a widget.
export function readWidget(files) {
  const html = files.get("index.html");
  const manifestBytes = files.get("manifest.json");
  if (!html || !manifestBytes) throw new Error("not an iCUE widget (no index.html or manifest.json at its top)");
  const manifest = JSON.parse(text(manifestBytes));
  const page = text(html);
  const head = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(page);
  if (!head) throw new Error("the widget's index.html has no <head>");
  const properties = [];
  for (const tag of head[1].match(META_RE) || []) {
    if (attr(tag, "name") !== "x-icue-property") continue;
    const name = attr(tag, "content");
    if (!name) continue;
    properties.push({ name, tag, label: attr(tag, "data-label"), type: attr(tag, "data-type"), defaultValue: attr(tag, "data-default"), values: attr(tag, "data-values") });
  }
  const groupsMatch = GROUPS_RE.exec(head[1]);
  const groups = groupsMatch ? JSON.parse(groupsMatch[1]) : [];
  const translationBytes = files.get("translation.json");
  const translation = translationBytes ? JSON.parse(text(translationBytes)) : {};
  return { files, manifest, properties, groups, translation };
}

// A layer id from a widget's name: lowercase letters and digits, unique among `taken`.
export function layerIdFor(name, taken) {
  const base = (String(name || "layer").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^[0-9]+/, "") || "layer").slice(0, 20);
  let id = base;
  for (let n = 2; taken.has(id); n++) id = base + n;
  return id;
}

function maxVersion(values) {
  const cmp = (a, b) => {
    const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d;
    }
    return 0;
  };
  const list = values.filter(Boolean);
  return list.length ? list.reduce((best, v) => (cmp(v, best) > 0 ? v : best)) : undefined;
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Checks a project before composing. Returns a list of problems (empty when fine).
export function checkProject(project, widgets) {
  const problems = [];
  if (!/^[a-z0-9]+(\.[a-z0-9]+){2,}$/.test(project.id || "")) problems.push("the widget id should look like io.github.yourname.widgetname (lowercase letters and digits)");
  if (!project.name || /[^\x20-\x7e]|['"<>&]/.test(project.name)) problems.push("the widget name should be plain ASCII without quotes or < > &");
  if (!/^\d+\.\d+\.\d+$/.test(project.version || "")) problems.push("the version should look like 0.1.0");
  // iCUE refuses a package whose manifest has these empty ("a required field is empty")
  if (!String(project.author || "").trim()) problems.push("the author is empty (iCUE needs it)");
  if (!String(project.description || "").trim()) problems.push("the description is empty (iCUE needs it)");
  const ids = new Set();
  const shown = project.layers.filter((l) => l.visible !== false && (!isTabGroup(l) || (l.members || []).some((m) => m.visible !== false)));
  if (!shown.length) problems.push("there is no layer to show");
  for (const group of project.layers.filter(isTabGroup)) {
    if (!LAYER_ID_RE.test(group.id)) problems.push(`tab group id '${group.id}' should be lowercase letters and digits, starting with a letter`);
    if (ids.has(group.id)) problems.push(`the id '${group.id}' is used twice`);
    ids.add(group.id);
    if (!(group.members || []).length) problems.push(`tab group '${group.id}' has no tabs`);
    if (!TAB_POSITIONS.includes(group.position || "top") || !TAB_ALIGNS.includes(group.align || "left") || !TAB_BUTTONS.includes(group.buttons || "text")) problems.push(`tab group '${group.id}': unknown tab bar settings`);
  }
  for (const layer of allLayers(project)) {
    if (!LAYER_ID_RE.test(layer.id)) problems.push(`layer id '${layer.id}' should be lowercase letters and digits, starting with a letter`);
    if (layer.id === "composer") problems.push("the layer id 'composer' is kept for the composed widget's own settings");
    if (ids.has(layer.id)) problems.push(`layer id '${layer.id}' is used twice`);
    ids.add(layer.id);
    if (layer.fit === "scale") {
      const c = layer.contentSize || {};
      if (!(c.width >= 100 && c.width <= 8000 && c.height >= 100 && c.height <= 8000)) problems.push(`layer '${layer.id}': the content size for scaling should be 100 to 8000 px each way`);
    }
    if (layer.url !== undefined) {
      if (!webPageHost(layer.url)) problems.push(`layer '${layer.id}': the web page address should start with http:// or https://`);
    } else if (!widgets.has(layer.widget)) {
      problems.push(`layer '${layer.id}': its widget is not loaded`);
    }
  }
  return problems;
}

// The files of composer/runtime/ that every composed widget carries.
export const RUNTIME_FILES = ["runtime.js", "runtime.css", "tabs.js", "tabs.css", "icon.svg"];

// Composes the project. widgets: Map of key -> widget files. runtime: Map of the runtime files
// (RUNTIME_FILES). background (optional): { name, bytes } to package.
// Returns { files: Map of path -> Uint8Array, warnings }.
export function compose(project, widgets, runtime, background = null) {
  const problems = checkProject(project, widgets);
  if (problems.length) throw new Error(problems.join("\n"));
  // Groups' members are layers too, in the group's place in the order (their place on the slot
  // is the group's, without its bar: the runtime works it out with tabs.js).
  const flat = [];
  const tabGroups = [];
  for (const entry of project.layers) {
    if (entry.visible === false) continue;
    if (!isTabGroup(entry)) {
      flat.push(entry);
      continue;
    }
    const members = entry.members.filter((m) => m.visible !== false);
    if (!members.length) continue;
    for (const m of members) flat.push({ ...m, x: entry.x, y: entry.y, width: entry.width, height: entry.height, opacity: entry.opacity ?? 1, group: entry.id });
    tabGroups.push({ entry, members });
  }
  const layers = flat.map((l) => ({ ...l, info: l.url !== undefined ? webPageInfo(l) : readWidget(widgets.get(l.widget)) }));
  const warnings = [];

  // settings: renamed per layer
  const metas = [];
  const groups = [];
  const titleKeys = []; // [composite key, layer, group key, translated?]
  for (const layer of layers) {
    const { info } = layer;
    for (const p of info.properties) {
      let tag = p.tag.replace(/(\scontent\s*=\s*)("[^"]*"|'[^']*')/i, (_, lead) => `${lead}"${layer.id}__${p.name}"`);
      if (!/\/>\s*$/.test(tag)) tag = tag.replace(/\s*>\s*$/, " />");
      // a starting value chosen in the editor (a JS expression, as iCUE's data-default is)
      if (layer.settings && Object.prototype.hasOwnProperty.call(layer.settings, p.name)) {
        const expr = String(layer.settings[p.name]);
        if (/["<>&]|[^\x20-\x7e]/.test(expr)) throw new Error(`layer '${layer.id}': the starting value of '${p.name}' has characters iCUE's settings reader rejects`);
        tag = /\sdata-default\s*=/i.test(tag)
          ? tag.replace(/(\sdata-default\s*=\s*)("[^"]*"|'[^']*')/i, (_, lead) => `${lead}"${expr}"`)
          : tag.replace(/\s*\/>\s*$/, () => ` data-default="${expr}" />`);
      }
      metas.push(tag.replace(/\s+/g, " "));
    }
    const widgetName = info.manifest.name || layer.id;
    const ownGroups = info.groups.length ? info.groups : info.properties.length ? [{ title: `'${widgetName}'`, properties: info.properties.map((p) => p.name) }] : [];
    for (const g of ownGroups) {
      const title = parseTitle(g.title);
      // "<widget> - <group>", or just the widget's name when its group is named after it
      const composite = (title.key === widgetName ? widgetName : `${widgetName} - ${title.key}`).replace(/['"<>&]/g, "");
      titleKeys.push([composite, layer, title.key, title.tr]);
      const group = { ...g, title: `tr('${composite}')`, properties: (g.properties || []).map((n) => `${layer.id}__${n}`) };
      groups.push(group);
    }
  }
  // the composed widget's background setting comes first
  metas.unshift(`<meta name="x-icue-property" content="${BACKGROUND_SETTING}" data-label="tr('${BACKGROUND_KEY}')" data-type="media-selector" data-filters="['*.webm', '*.gif', '*.png', '*.jpg', '*.jpeg', '*.bmp']" />`);
  groups.unshift({ title: `tr('${BACKGROUND_KEY}')`, properties: [BACKGROUND_SETTING] });
  const groupsJson = JSON.stringify(groups, null, 2);
  if (/[&<>]/.test(groupsJson)) throw new Error("a settings group contains & < or >, which iCUE's settings reader rejects");
  const head = metas.join("\n");
  if (/[^\x00-\x7f]/.test(head + groupsJson)) throw new Error("a layer's settings are not plain ASCII, which iCUE's settings reader rejects");

  // translations: merged; the group titles get their own keys
  const languages = new Set(["en"]);
  for (const layer of layers) for (const lang of Object.keys(layer.info.translation)) languages.add(lang);
  const translation = {};
  const backgroundWord = { en: "Background", ja: "背景" };
  for (const lang of languages) translation[lang] = { translation: { [project.name]: project.name, [BACKGROUND_KEY]: backgroundWord[lang] || "Background" } };
  for (const layer of layers) {
    for (const [lang, entry] of Object.entries(layer.info.translation)) {
      for (const [key, value] of Object.entries((entry && entry.translation) || {})) {
        const current = translation[lang].translation[key];
        if (current !== undefined && current !== value) {
          warnings.push(`'${key}' (${lang}) differs between layers; kept "${current}"`);
          continue;
        }
        translation[lang].translation[key] = value;
      }
    }
  }
  for (const [composite, layer, key, isTr] of titleKeys) {
    const widgetName = layer.info.manifest.name || layer.id;
    for (const lang of languages) {
      const own = (layer.info.translation[lang] && layer.info.translation[lang].translation) || {};
      const named = own[widgetName] || widgetName;
      translation[lang].translation[composite] = key === widgetName ? named : `${named} - ${isTr && own[key] ? own[key] : key}`;
    }
  }

  // manifest: merged
  const permissions = [];
  const seen = new Set();
  for (const layer of layers) {
    for (const p of layer.info.manifest.permissions || []) {
      const key = JSON.stringify(p);
      if (!seen.has(key)) { seen.add(key); permissions.push(p); }
    }
  }
  const modules = [];
  const moduleOwners = new Map();
  for (const layer of layers) {
    for (const m of layer.info.manifest.modules || []) {
      const name = m.split("/").pop().replace(/\.m?js$/, "");
      const bytes = layer.info.files.get(m);
      const owner = moduleOwners.get(name);
      if (owner) {
        if (!bytes || !sameBytes(owner.bytes, bytes)) throw new Error(`the settings module '${name}' is in two layers with different code`);
        continue; // the same module from another copy of the same widget
      }
      moduleOwners.set(name, { bytes: bytes || new Uint8Array() });
      modules.push(`layers/${layer.id}/${m}`);
    }
  }
  const manifest = {
    author: project.author || "",
    id: project.id,
    name: project.name,
    description: project.description || "",
    version: project.version,
    preview_icon: "composer/icon.svg",
    min_app_version: maxVersion(layers.map((l) => l.info.manifest.min_app_version)),
    min_framework_version: maxVersion(layers.map((l) => l.info.manifest.min_framework_version)) || "1.0.0",
    os: [{ platform: "windows" }],
    supported_devices: [{ type: "dashboard_lcd", features: ["sensor-screen"] }],
    interactive: layers.some((l) => l.interactive),
    permissions
  };
  // a layout of web pages only has no widget to take it from; iCUE wants one (the widgets here say 5.45)
  if (!manifest.min_app_version) manifest.min_app_version = "5.45";
  if (modules.length) manifest.modules = modules;
  // iCUE's plugins (such as its sensors) are asked for by the composed widget, and iCUE puts them
  // on its page only: a layer reads them from there (PC Status does), as nothing passes a plugin's
  // own events on to the layers
  const plugins = [...new Set(layers.flatMap((l) => l.info.manifest.required_plugins || []))];
  if (plugins.length) {
    manifest.required_plugins = plugins;
    warnings.push(`layers use iCUE plugins (${plugins.join(", ")}): a layer must read them from the page holding it, as a plugin's own events do not reach the layers`);
  }

  // the packaged background
  let packaged = null;
  if (background && background.bytes && background.bytes.length) {
    const ext = String(background.name || "").split(".").pop().toLowerCase();
    if (!BACKGROUND_TYPES[ext]) throw new Error(`the background '${background.name}' cannot be shown in a widget: use ${BACKGROUND_HELP}`);
    packaged = { src: `composer/background.${ext}`, kind: BACKGROUND_TYPES[ext] };
    if (background.bytes.length > 100 * 1024 * 1024) warnings.push(`the background is ${Math.round(background.bytes.length / 1048576)} MB, so the package is large`);
  }

  // the page
  // a tab shows its own label and icon: a built-in icon, or else the widget's own (a web page: a globe)
  const tabIcon = (layer) => {
    if (layer.icon && layer.icon !== "widget") return { name: layer.icon };
    if (layer.url !== undefined) return { name: "globe" };
    const own = layer.info.manifest.preview_icon;
    return own && layer.info.files.has(own) ? { src: `layers/${layer.id}/${own}` } : { name: "window" };
  };
  const byId = new Map(layers.map((l) => [l.id, l]));
  const groupsLayout = tabGroups.map(({ entry, members }) => ({
    id: entry.id,
    x: entry.x, y: entry.y, width: entry.width, height: entry.height,
    opacity: entry.opacity ?? 1,
    position: entry.position || "top",
    align: entry.align || "left",
    buttons: entry.buttons || "text",
    active: Math.max(0, Math.min(members.length - 1, Number(entry.active) || 0)),
    members: members.map((m) => m.id),
    tabs: members.map((m) => {
      const l = byId.get(m.id);
      return { label: String(m.label || (l.url !== undefined ? "Web page" : l.info.manifest.name) || m.id), icon: tabIcon(l) };
    })
  }));
  const layout = {
    canvas: project.canvas,
    background: packaged,
    groups: groupsLayout,
    layers: layers.map((l) => ({
      id: l.id,
      x: l.x, y: l.y, width: l.width, height: l.height,
      opacity: l.opacity ?? 1,
      interactive: !!l.interactive,
      web: l.url !== undefined,
      group: l.group || null,
      scale: l.fit === "scale" && l.contentSize ? { width: l.contentSize.width, height: l.contentSize.height } : null,
      properties: l.info.properties.map((p) => p.name)
    }))
  };
  const index = [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="utf-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
    `  <title>tr('${project.name}')</title>`,
    '  <link rel="icon" href="composer/icon.svg" type="image/svg+xml" />',
    '  <link rel="stylesheet" href="composer/runtime.css" />',
    '  <link rel="stylesheet" href="composer/tabs.css" />',
    ...metas.map((m) => "  " + m),
    '  <script id="x-icue-groups" type="application/json">',
    groupsJson.split("\n").map((line) => "  " + line).join("\n"),
    "  </script>",
    "</head>",
    "<body>",
    '  <div id="composer-background"></div>',
    ...layers.map((l) => `  <iframe id="layer-${l.id}" class="layer" src="${l.url !== undefined ? escapeHtml(webPageAddress(l.url)) : `layers/${l.id}/index.html`}" title="${escapeHtml(l.info.manifest.name || l.id)}"${l.url !== undefined ? ' allow="autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write"' : ""}></iframe>`),
    '  <script id="composer-layout" type="application/json">',
    "  " + JSON.stringify(layout).replace(/</g, "\\u003c"),
    "  </script>",
    '  <script src="composer/tabs.js"></script>',
    '  <script src="composer/runtime.js"></script>',
    "</body>",
    "</html>",
    ""
  ].join("\n");

  const out = new Map();
  out.set("index.html", encoder.encode(index));
  out.set("manifest.json", encoder.encode(JSON.stringify(manifest, null, 2) + "\n"));
  out.set("translation.json", encoder.encode(JSON.stringify(translation, null, 2) + "\n"));
  for (const name of RUNTIME_FILES) {
    if (!runtime.get(name)) throw new Error(`the composer's runtime file '${name}' is missing`);
    out.set(`composer/${name}`, runtime.get(name));
  }
  if (packaged) out.set(packaged.src, background.bytes);
  for (const layer of layers) {
    for (const [path, bytes] of layer.info.files) out.set(`layers/${layer.id}/${path}`, bytes);
  }
  return { files: out, warnings };
}

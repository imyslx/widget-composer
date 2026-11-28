// Builds the PoC widget described in layers.json.
//
// Each layer's widget folder is copied as it is into <out>/layers/<id>/. The settings, the
// settings groups, the translations and the manifest fields of all layers are merged into the
// top page, which shows the layers in iframes (runtime/bridge.js relays iCUE data to them).
//
// The output goes to local/ (not in Git), because it contains copies of other people's widgets.
// Usage: node composer/poc/assemble.mjs   then   icuewidget package <out> -o dist/<name>.icuewidget

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const config = JSON.parse(fs.readFileSync(path.join(here, "layers.json"), "utf8"));

const PROPERTY_RE = /<meta\s+name="x-icue-property"[\s\S]*?\/>/g;
const GROUPS_RE = /<script[^>]*id="x-icue-groups"[^>]*>([\s\S]*?)<\/script>/;

function fail(message) {
  console.error("assemble: " + message);
  process.exit(1);
}

function resolveSource(from) {
  const expanded = from.replace(/%([A-Z_]+)%/g, (_, name) => process.env[name] ?? "");
  return path.isAbsolute(expanded) ? expanded : path.join(repo, expanded);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function compareVersions(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function maxVersion(values) {
  return values.filter(Boolean).reduce((best, v) => (compareVersions(v, best) > 0 ? v : best));
}

// ---- read every layer ----

const out = path.join(repo, config.out);
const layers = config.layers.map((layer) => {
  const source = resolveSource(layer.from);
  if (!fs.existsSync(path.join(source, "index.html"))) fail(`layer '${layer.id}': no index.html in ${source}`);
  const html = fs.readFileSync(path.join(source, "index.html"), "utf8");
  const head = /<head>([\s\S]*?)<\/head>/i.exec(html);
  if (!head) fail(`layer '${layer.id}': no <head>`);

  const properties = (head[1].match(PROPERTY_RE) || []).map((tag) => {
    const name = /content="([^"]+)"/.exec(tag)[1];
    let meta = tag;
    if (layer.defaults && Object.prototype.hasOwnProperty.call(layer.defaults, name)) {
      meta = meta.replace(/data-default="[^"]*"/, `data-default="${layer.defaults[name]}"`);
    }
    return { name, meta };
  });

  const groupsMatch = GROUPS_RE.exec(head[1]);
  const groups = groupsMatch ? JSON.parse(groupsMatch[1]) : [];
  const manifest = readJson(path.join(source, "manifest.json"));
  const translationFile = path.join(source, "translation.json");
  const translation = fs.existsSync(translationFile) ? readJson(translationFile) : {};
  return { ...layer, source, properties, groups, manifest, translation };
});

// ---- check that the layers do not clash ----

const propertyOwners = new Map();
for (const layer of layers) {
  for (const p of layer.properties) {
    if (propertyOwners.has(p.name)) fail(`setting '${p.name}' is in both '${propertyOwners.get(p.name)}' and '${layer.id}'`);
    propertyOwners.set(p.name, layer.id);
  }
}

const moduleNames = new Map();
for (const layer of layers) {
  for (const m of layer.manifest.modules || []) {
    const name = path.basename(m).replace(/\.m?js$/, "");
    if (moduleNames.has(name)) fail(`module '${name}' is in both '${moduleNames.get(name)}' and '${layer.id}'`);
    moduleNames.set(name, layer.id);
  }
}

// ---- merge ----

const groups = layers.flatMap((layer) => layer.groups);
const groupsJson = JSON.stringify(groups, null, 2);
if (/[&<>]/.test(groupsJson)) fail("settings groups contain & < or >, which iCUE's head parser rejects");

const translation = {};
for (const layer of layers) {
  for (const [lang, entry] of Object.entries(layer.translation)) {
    translation[lang] ??= { translation: {} };
    for (const [key, value] of Object.entries(entry.translation || {})) {
      const current = translation[lang].translation[key];
      if (current !== undefined && current !== value) {
        console.warn(`assemble: '${key}' (${lang}) differs between layers; keeping "${current}"`);
        continue;
      }
      translation[lang].translation[key] = value;
    }
  }
}
for (const lang of Object.keys(translation)) {
  translation[lang].translation[config.name] = config.name;
}

const permissions = [];
const seenPermissions = new Set();
for (const layer of layers) {
  for (const p of layer.manifest.permissions || []) {
    const key = JSON.stringify(p);
    if (!seenPermissions.has(key)) {
      seenPermissions.add(key);
      permissions.push(p);
    }
  }
}

const manifest = {
  author: config.author,
  id: config.id,
  name: config.name,
  description: config.description,
  version: config.version,
  preview_icon: "composer/icon.svg",
  min_app_version: maxVersion(layers.map((l) => l.manifest.min_app_version)),
  min_framework_version: maxVersion(layers.map((l) => l.manifest.min_framework_version)),
  os: [{ platform: "windows" }],
  supported_devices: config.supported_devices,
  interactive: layers.some((l) => l.manifest.interactive || l.interactive),
  modules: layers.flatMap((l) => (l.manifest.modules || []).map((m) => `layers/${l.id}/${m}`)),
  permissions
};

const runtimeConfig = {
  layers: layers.map((l) => ({
    id: l.id,
    properties: l.properties.map((p) => p.name),
    backdrop: l.backdrop || null
  }))
};

const indexHtml = [
  "<!DOCTYPE html>",
  '<html lang="en">',
  "<head>",
  '  <meta charset="utf-8" />',
  '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
  `  <title>tr('${config.name}')</title>`,
  '  <link rel="icon" href="composer/icon.svg" type="image/svg+xml" />',
  '  <link rel="stylesheet" href="composer/composer.css" />',
  ...layers.flatMap((l) => l.properties.map((p) => "  " + p.meta)),
  '  <script id="x-icue-groups" type="application/json">',
  groupsJson.split("\n").map((line) => "  " + line).join("\n"),
  "  </script>",
  "</head>",
  "<body>",
  ...layers.map((l) =>
    `  <iframe id="layer-${l.id}" class="layer${l.interactive ? "" : " passive"}" src="layers/${l.id}/index.html" title="${l.id}"></iframe>`),
  '  <script id="composer-layers" type="application/json">',
  "  " + JSON.stringify(runtimeConfig),
  "  </script>",
  '  <script src="composer/bridge.js"></script>',
  "</body>",
  "</html>",
  ""
].join("\n");

// ---- write ----

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "composer"), { recursive: true });
for (const layer of layers) {
  fs.cpSync(layer.source, path.join(out, "layers", layer.id), { recursive: true });
}
for (const file of ["bridge.js", "composer.css", "icon.svg"]) {
  fs.copyFileSync(path.join(here, "runtime", file), path.join(out, "composer", file));
}
fs.writeFileSync(path.join(out, "index.html"), indexHtml);
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
fs.writeFileSync(path.join(out, "translation.json"), JSON.stringify(translation, null, 2) + "\n");

console.log(`assemble: wrote ${path.relative(repo, out)} (${layers.map((l) => l.id).join(" behind ")})`);

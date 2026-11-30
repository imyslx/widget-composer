// Composes a project from the command line (the editor does the same in the browser).
//
// Usage: node composer/cli.mjs <project.json>
//
// The project is the editor's layout, with "from" on each layer: a widget folder or an
// .icuewidget package (relative paths are from the repository; %APPDATA% and the like are
// expanded), or "url" for a web page layer. "background": { "from": "<image or video>" }
// packages a background. The result goes to local/compose/<name>/ and local/compose/<name>.icuewidget,
// outside Git, because it holds copies of the widgets it was made from.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compose, allLayers, RUNTIME_FILES } from "./core/compose.js";
import { readZip, writeZip } from "./core/zip.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");

function fail(message) {
  console.error("composer: " + message);
  process.exit(1);
}

function resolve(from) {
  const expanded = from.replace(/%([A-Z_]+)%/g, (_, name) => process.env[name] ?? "");
  return path.isAbsolute(expanded) ? expanded : path.join(repo, expanded);
}

function readFolder(dir) {
  const files = new Map();
  const walk = (sub) => {
    for (const entry of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) {
      const rel = sub ? `${sub}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(rel);
      else if (entry.isFile()) files.set(rel, new Uint8Array(fs.readFileSync(path.join(dir, rel))));
    }
  };
  walk("");
  return files;
}

const projectFile = process.argv[2];
if (!projectFile) fail("usage: node composer/cli.mjs <project.json>");
const project = JSON.parse(fs.readFileSync(projectFile, "utf8"));

const widgets = new Map();
for (const layer of allLayers(project)) {
  if (layer.url !== undefined) continue; // a web page layer: nothing to read
  const source = resolve(layer.from);
  if (!fs.existsSync(source)) fail(`layer '${layer.id}': ${source} does not exist`);
  const files = fs.statSync(source).isDirectory() ? readFolder(source) : await readZip(fs.readFileSync(source));
  layer.widget = layer.from;
  widgets.set(layer.widget, files);
}

const runtime = new Map(RUNTIME_FILES.map((name) => [name, new Uint8Array(fs.readFileSync(path.join(here, "runtime", name)))]));
// "background": { "from": "<image or video>" } packages a background behind all layers
let background = null;
if (project.background && project.background.from) {
  const file = resolve(project.background.from);
  if (!fs.existsSync(file)) fail(`background: ${file} does not exist`);
  background = { name: path.basename(file), bytes: new Uint8Array(fs.readFileSync(file)) };
}
let result;
try {
  result = compose(project, widgets, runtime, background);
} catch (e) {
  fail(e.message);
}
for (const w of result.warnings) console.warn("composer: " + w);

const slug = project.id.split(".").pop();
const outDir = path.join(repo, "local", "compose", slug);
fs.rmSync(outDir, { recursive: true, force: true });
for (const [rel, bytes] of result.files) {
  const file = path.join(outDir, ...rel.split("/"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}
const packageFile = path.join(repo, "local", "compose", `${slug}.icuewidget`);
fs.writeFileSync(packageFile, writeZip(result.files));
console.log(`composer: wrote ${path.relative(repo, outDir)} and ${path.relative(repo, packageFile)} (${result.files.size} files)`);

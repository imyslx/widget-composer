// A small ZIP reader and writer for .icuewidget packages, for the browser and for Node.
//
// Writing makes stored (uncompressed) entries with no folder entries, which is what
// icuewidget-cli makes. Reading takes stored and deflated entries (deflated ones through
// DecompressionStream("deflate-raw")). Paths that could leave the package (absolute, "..",
// backslashes) and very large packages are refused.

const MAX_FILES = 4000;
const MAX_TOTAL = 512 * 1024 * 1024; // bytes, uncompressed

let crcTable = null;

export function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// A path inside a package: forward slashes, no leading slash, no "." or ".." parts.
export function safePath(name) {
  if (typeof name !== "string" || !name || name.includes("\\") || name.startsWith("/") || /^[a-zA-Z]:/.test(name)) return null;
  const parts = name.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return null;
  return name;
}

function dosTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

// files: Map or array of [path, Uint8Array]. Returns the package as a Uint8Array.
export function writeZip(files, date = new Date()) {
  const encoder = new TextEncoder();
  const entries = [];
  let size = 0;
  for (const [path, data] of files) {
    if (!safePath(path)) throw new Error(`zip: bad path '${path}'`);
    const name = encoder.encode(path);
    entries.push({ name, data, crc: crc32(data), offset: 0 });
    size += 30 + name.length + data.length + 46 + name.length;
  }
  const out = new Uint8Array(size + 22);
  const view = new DataView(out.buffer);
  const { time, day } = dosTime(date);
  let at = 0;
  const header = (sig, central, e) => {
    view.setUint32(at, sig, true); at += 4;
    if (central) { view.setUint16(at, 20, true); at += 2; } // made by
    view.setUint16(at, 20, true); at += 2;                  // needed to extract
    view.setUint16(at, 0x0800, true); at += 2;              // flags: UTF-8 names
    view.setUint16(at, 0, true); at += 2;                   // stored
    view.setUint16(at, time, true); at += 2;
    view.setUint16(at, day, true); at += 2;
    view.setUint32(at, e.crc, true); at += 4;
    view.setUint32(at, e.data.length, true); at += 4;
    view.setUint32(at, e.data.length, true); at += 4;
    view.setUint16(at, e.name.length, true); at += 2;
    view.setUint16(at, 0, true); at += 2;                   // extra
    if (central) {
      view.setUint16(at, 0, true); at += 2;                 // comment
      view.setUint16(at, 0, true); at += 2;                 // disk
      view.setUint16(at, 0, true); at += 2;                 // internal attributes
      view.setUint32(at, 0, true); at += 4;                 // external attributes
      view.setUint32(at, e.offset, true); at += 4;
    }
    out.set(e.name, at); at += e.name.length;
  };
  for (const e of entries) {
    e.offset = at;
    header(0x04034b50, false, e);
    out.set(e.data, at); at += e.data.length;
  }
  const dirStart = at;
  for (const e of entries) header(0x02014b50, true, e);
  const dirSize = at - dirStart;
  view.setUint32(at, 0x06054b50, true); at += 4;
  view.setUint16(at, 0, true); at += 2;
  view.setUint16(at, 0, true); at += 2;
  view.setUint16(at, entries.length, true); at += 2;
  view.setUint16(at, entries.length, true); at += 2;
  view.setUint32(at, dirSize, true); at += 4;
  view.setUint32(at, dirStart, true); at += 4;
  view.setUint16(at, 0, true); at += 2;
  return out.subarray(0, at);
}

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Returns a Map of path -> Uint8Array. Folder entries are skipped.
export async function readZip(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error("zip: not a ZIP file");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count > MAX_FILES) throw new Error(`zip: too many files (${count})`);
  const decoder = new TextDecoder();
  const files = new Map();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("zip: broken central directory");
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const offset = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith("/")) continue;
    const path = safePath(name);
    if (!path) throw new Error(`zip: refused path '${name}'`);
    total += size;
    if (total > MAX_TOTAL) throw new Error("zip: package is too large");
    if (view.getUint32(offset, true) !== 0x04034b50) throw new Error(`zip: broken entry '${name}'`);
    const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
    const raw = bytes.subarray(start, start + compressed);
    let data;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = await inflateRaw(raw);
    else throw new Error(`zip: '${name}' uses an unsupported compression (${method})`);
    if (data.length !== size) throw new Error(`zip: '${name}' has the wrong size`);
    files.set(path, data);
  }
  return files;
}

"use strict";

/* Now Playing: what is playing on the PC, with its picture, and buttons to play or pause it and to
 * go to the next or the previous track. The music plays wherever it already does (a browser, a
 * music app); this is its remote. Everything comes from iCUE's media plugin (scripts/media.js).
 *
 * Browser checks: ?bg=balanced (background style), ?backdrop=1 (something behind the glass).
 */

const query = new URLSearchParams(window.location.search);
const BACKGROUND_STYLES = ["opaque", "balanced", "rich", "light"];

let media = null;   // { playPause, next, previous }
let now = { title: "", artist: "", album: "", playing: false, thumbnail: "" };

function setText(id, text) {
  const el = document.getElementById(id);
  if (el.textContent !== text) el.textContent = text;
}

function render() {
  const card = document.querySelector(".card");
  const nothing = !now.title;
  card.classList.toggle("is-empty", nothing);
  card.classList.toggle("is-playing", now.playing);
  setText("title", nothing ? "Nothing playing" : now.title);
  setText("artist", nothing ? "Play something on this PC" : [now.artist, now.album].filter(Boolean).join("  ·  "));
  const picture = now.thumbnail && /^data:image\/|^https?:/.test(now.thumbnail) ? now.thumbnail : "";
  ["art", "backdrop"].forEach(function (id) {
    const img = document.getElementById(id);
    if (img.getAttribute("src") !== picture) {
      if (picture) img.setAttribute("src", picture);
      else img.removeAttribute("src");
    }
  });
  card.classList.toggle("has-art", !!picture);
  document.getElementById("play").setAttribute("aria-label", now.playing ? "Pause" : "Play");
}

// The picture's frame takes the picture's shape: square for an album's, 16:9 for a video's.
document.getElementById("art").addEventListener("load", function () {
  const ratio = this.naturalWidth && this.naturalHeight ? this.naturalWidth / this.naturalHeight : 1;
  document.querySelector(".card").style.setProperty("--art-ratio", Math.min(Math.max(ratio, 1), 16 / 9).toFixed(3));
});

function button(id, action, flip) {
  document.getElementById(id).addEventListener("click", function () {
    if (!media || !media[action]()) return;
    if (flip) {
      // show the other state at once; the next read sets it right
      now = Object.assign({}, now, { playing: !now.playing });
      render();
    }
  });
}

function applyBackgroundStyle() {
  const setting = query.get("bg") || (typeof backgroundStyle !== "undefined" ? backgroundStyle : "");
  document.documentElement.dataset.bg = BACKGROUND_STYLES.includes(setting) ? setting : "opaque";
  if (query.has("backdrop")) document.documentElement.dataset.backdrop = "";
}

const icueHandlers = {
  onICUEInitialized: applyBackgroundStyle,
  onDataUpdated: applyBackgroundStyle
};
try {
  icueEvents = icueHandlers;
} catch (error) {
  window.icueEvents = icueHandlers;
}

applyBackgroundStyle();
render();
media = NowPlayingMedia.start(function (state) {
  now = state;
  render();
});
button("prev", "previous", false);
button("play", "playPause", true);
button("next", "next", false);

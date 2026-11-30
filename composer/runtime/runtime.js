// Composer runtime: places each layer's iframe where the layout says, and relays iCUE's data and
// events to the layers.
//
// What iCUE does (checked on iCUE 5.54 with a probe widget): it puts iCUE, the setting values and
// uniqueId into iframes too, but it only calls the top page's icueEvents. So this page receives the events,
// copies each layer's settings into its window under the names the layer knows (the composed
// widget has them as "<layer id>__<name>"), gives each layer its own uniqueId, and calls the
// layer's handlers. The layers' files are not changed.
//
// The layout is in canvas px. The canvas is scaled to fit the slot (keeping its proportions) and
// centred; on the slot it was made for, nothing is scaled.
//
// Not strict on purpose: icueEvents is assigned to the name iCUE provides.

var composerLayout = JSON.parse(document.getElementById("composer-layout").textContent);
var composerInitialized = false;

function composerRead(name) {
  try {
    return Function("return typeof " + name + " !== 'undefined' ? " + name + " : undefined")();
  } catch (e) {
    return undefined;
  }
}

function composerFrame(layer) {
  return document.getElementById("layer-" + layer.id);
}

// ---- tab groups ----
// A group's layers share its place without its bar (tabs.js works out both). Only the chosen
// tab's layer shows and takes taps; the others are hidden but keep running. The choice is kept
// per placed widget, so it comes back when iCUE starts again.

var composerGroups = {};   // id -> { group, bar, active }

function composerTabKey(group) {
  return "composer-tabs:" + (composerRead("uniqueId") || "default") + ":" + group.id;
}

function composerLoadTabs() {
  (composerLayout.groups || []).forEach(function (group) {
    var g = composerGroups[group.id], saved = null;
    try { saved = localStorage.getItem(composerTabKey(group)); } catch (e) { saved = null; }
    var n = Number(saved);
    g.active = saved !== null && n >= 0 && n < group.members.length ? n : group.active || 0;
  });
}

function composerSelectTab(group, index) {
  composerGroups[group.id].active = index;
  try { localStorage.setItem(composerTabKey(group), String(index)); } catch (e) {}
  composerPlace();
}

function composerBuildTabs() {
  (composerLayout.groups || []).forEach(function (group) {
    var bar = ComposerTabs.build(group, group.tabs, function (index) { composerSelectTab(group, index); });
    document.body.appendChild(bar);
    composerGroups[group.id] = { group: group, bar: bar, active: group.active || 0 };
  });
}

function composerPlace() {
  var canvas = composerLayout.canvas;
  var vw = window.innerWidth, vh = window.innerHeight;
  var k = Math.min(vw / canvas.width, vh / canvas.height);
  var ox = (vw - canvas.width * k) / 2, oy = (vh - canvas.height * k) / 2;
  var put = function (s, r) {
    s.left = ox + r.x * k + "px";
    s.top = oy + r.y * k + "px";
    s.width = r.width * k + "px";
    s.height = r.height * k + "px";
  };
  var lastZ = {};
  composerLayout.layers.forEach(function (layer, i) {
    var s = composerFrame(layer).style;
    var g = layer.group ? composerGroups[layer.group] : null;
    var shown = !g || g.group.members[g.active] === layer.id;
    var box = g ? ComposerTabs.contentRect(g.group) : layer;
    if (layer.scale) {
      // drawn at its content size and zoomed to fit the box (keeping its proportions, centred)
      var c = layer.scale, z = Math.min(box.width / c.width, box.height / c.height) * k;
      s.left = ox + box.x * k + (box.width * k - c.width * z) / 2 + "px";
      s.top = oy + box.y * k + (box.height * k - c.height * z) / 2 + "px";
      s.width = c.width + "px";
      s.height = c.height + "px";
      s.transformOrigin = "0 0";
      s.transform = "scale(" + z + ")";
    } else {
      put(s, box);
      s.transform = "";
    }
    s.opacity = String(layer.opacity);
    s.zIndex = String(2 * i + 1);
    s.visibility = shown ? "visible" : "hidden";
    s.pointerEvents = shown && layer.interactive ? "auto" : "none";
    if (g) lastZ[layer.group] = 2 * i + 2;
  });
  Object.keys(composerGroups).forEach(function (id) {
    var g = composerGroups[id], s = g.bar.style;
    put(s, ComposerTabs.barRect(g.group));
    s.zIndex = String(lastZ[id] || 1);
    s.opacity = String(g.group.opacity !== undefined ? g.group.opacity : 1);
    s.setProperty("--k", String(k));
    ComposerTabs.setActive(g.bar, g.active);
  });
}

// The layer's handlers, whether it set them as a window property or as the global name.
function composerHandlers(w) {
  try {
    return w.Function("return typeof icueEvents !== 'undefined' ? icueEvents : undefined")();
  } catch (e) {
    return w.icueEvents;
  }
}

function composerRelay(layer, eventName) {
  if (layer.web) return; // a web page is not a widget: nothing to relay
  try {
    var w = composerFrame(layer).contentWindow;
    if (!w) return;
    for (var i = 0; i < layer.properties.length; i++) {
      var value = composerRead(layer.id + "__" + layer.properties[i]);
      if (value !== undefined) w[layer.properties[i]] = value;
    }
    var shared = ["iCUE", "iCUE_initialized"];
    for (var j = 0; j < shared.length; j++) {
      var v = composerRead(shared[j]);
      if (v !== undefined) w[shared[j]] = v;
    }
    var uid = composerRead("uniqueId");
    if (uid !== undefined) w.uniqueId = uid + "-" + layer.id;
    var handlers = composerHandlers(w);
    if (handlers && typeof handlers[eventName] === "function") handlers[eventName]();
  } catch (e) {
    console.warn("Composer: relay to layer '" + layer.id + "' failed:", e);
  }
}

function composerRelayAll(eventName) {
  composerLayout.layers.forEach(function (layer) { composerRelay(layer, eventName); });
}

// ---- the background ----
// The one chosen in the widget's "Background" setting (iCUE's media picker) wins, placed as iCUE's
// picker sets it: positionX/Y and scale are measured on a baseWidth x baseHeight box, which is
// fitted into the slot, and the picture turns by angle around its own middle. Otherwise the one
// packaged with the widget fills the slot.

var composerBackground = { key: "", media: null, chosen: null };

function composerIsVideo(src) {
  return /\.(mp4|webm|mkv|mov|m4v|ogv)(\?|#|$)/i.test(src);
}

function composerApplyBackground() {
  var chosen = composerRead("composer__background");
  var path = chosen && chosen.pathToAsset ? String(chosen.pathToAsset) : "";
  var packaged = composerLayout.background;
  var src = path || (packaged ? packaged.src : "");
  var box = document.getElementById("composer-background");
  if (src !== composerBackground.key) {
    box.textContent = "";
    composerBackground = { key: src, media: null, chosen: null };
    if (src) {
      var video = path ? composerIsVideo(src) : packaged.kind === "video";
      var media = document.createElement(video ? "video" : "img");
      if (video) {
        media.muted = true;
        media.loop = true;
        media.autoplay = true;
        media.playsInline = true;
        media.setAttribute("muted", "");
      }
      media.addEventListener(video ? "loadedmetadata" : "load", composerPlaceBackground);
      media.src = src;
      box.appendChild(media);
      composerBackground.media = media;
      if (video) {
        var playing = media.play();
        if (playing && playing.catch) playing.catch(function () {});
      }
    }
  }
  composerBackground.chosen = path ? chosen : null;
  composerPlaceBackground();
}

function composerPlaceBackground() {
  var media = composerBackground.media;
  if (!media) return;
  var c = composerBackground.chosen;
  if (!c) {
    media.className = "fill";
    media.style.transform = "";
    return;
  }
  media.className = "placed";
  var k = Math.min(window.innerWidth / (Number(c.baseWidth) || 100), window.innerHeight / (Number(c.baseHeight) || 100));
  var scale = (c.scale !== undefined ? Number(c.scale) : 1) * k;
  var w = media.videoWidth || media.naturalWidth || 0, h = media.videoHeight || media.naturalHeight || 0;
  media.style.transform =
    "translate(" + (Number(c.positionX) || 0) * k + "px, " + (Number(c.positionY) || 0) * k + "px) " +
    "scale(" + scale + ") " +
    "translate(" + w / 2 + "px, " + h / 2 + "px) rotate(" + (Number(c.angle) || 0) + "deg) translate(" + -w / 2 + "px, " + -h / 2 + "px)";
}

// A layer that loads after iCUE is ready still needs its first event.
composerLayout.layers.forEach(function (layer) {
  composerFrame(layer).addEventListener("load", function () {
    if (composerInitialized) composerRelay(layer, "onICUEInitialized");
  });
});

icueEvents = {
  onICUEInitialized: function () {
    composerInitialized = true;
    composerLoadTabs(); // uniqueId is known now
    composerPlace();
    composerApplyBackground();
    composerRelayAll("onICUEInitialized");
  },
  onDataUpdated: function () {
    composerApplyBackground();
    composerRelayAll("onDataUpdated");
  },
  onUpdateRequested: function () {
    composerRelayAll("onUpdateRequested");
  }
};

composerBuildTabs();
composerLoadTabs();
composerPlace();
composerApplyBackground();
window.addEventListener("resize", function () {
  composerPlace();
  composerPlaceBackground();
});

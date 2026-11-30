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

function composerPlace() {
  var canvas = composerLayout.canvas;
  var vw = window.innerWidth, vh = window.innerHeight;
  var k = Math.min(vw / canvas.width, vh / canvas.height);
  var ox = (vw - canvas.width * k) / 2, oy = (vh - canvas.height * k) / 2;
  composerLayout.layers.forEach(function (layer, i) {
    var s = composerFrame(layer).style;
    s.left = ox + layer.x * k + "px";
    s.top = oy + layer.y * k + "px";
    s.width = layer.width * k + "px";
    s.height = layer.height * k + "px";
    s.opacity = String(layer.opacity);
    s.zIndex = String(i + 1);
    s.pointerEvents = layer.interactive ? "auto" : "none";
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

composerPlace();
composerApplyBackground();
window.addEventListener("resize", function () {
  composerPlace();
  composerPlaceBackground();
});

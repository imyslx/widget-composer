// Composer runtime: places each layer's iframe where the layout says, and relays iCUE's data and
// events to the layers.
//
// What iCUE does (docs/phase1-probe-results.md): it puts iCUE, the setting values and uniqueId
// into iframes too, but it only calls the top page's icueEvents. So this page receives the events,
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

// A layer that loads after iCUE is ready still needs its first event.
composerLayout.layers.forEach(function (layer) {
  composerFrame(layer).addEventListener("load", function () {
    if (composerInitialized) composerRelay(layer, "onICUEInitialized");
  });
});

icueEvents = {
  onICUEInitialized: function () {
    composerInitialized = true;
    composerRelayAll("onICUEInitialized");
  },
  onDataUpdated: function () {
    composerRelayAll("onDataUpdated");
  },
  onUpdateRequested: function () {
    composerRelayAll("onUpdateRequested");
  }
};

composerPlace();
window.addEventListener("resize", composerPlace);

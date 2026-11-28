// Composer bridge: shows each layer in a full-size iframe and relays iCUE data to it.
//
// What iCUE does (see docs/phase1-probe-results.md): it injects iCUE, the setting values and
// uniqueId into iframes too, but it only calls the top page's icueEvents. So this page receives
// the events, copies the current values into each layer, and calls the layer's own handlers.
// The layers' files are copied as they are; nothing in them is changed.
//
// Not strict on purpose: icueEvents is assigned to the name iCUE provides.

var composerConfig = JSON.parse(document.getElementById("composer-layers").textContent);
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

// Copy the values a layer reads into its window, then call its handler for this event.
function composerRelay(layer, eventName) {
  var frame = composerFrame(layer);
  try {
    var w = frame.contentWindow;
    if (!w) return;
    var names = layer.properties.concat(["iCUE", "uniqueId", "iCUE_initialized"]);
    for (var i = 0; i < names.length; i++) {
      var value = composerRead(names[i]);
      if (value !== undefined) w[names[i]] = value;
    }
    var handlers = w.icueEvents;
    if (handlers && typeof handlers[eventName] === "function") {
      handlers[eventName]();
    }
  } catch (e) {
    console.warn("Composer: relay to layer '" + layer.id + "' failed:", e);
  }
}

function composerRelayAll(eventName) {
  composerConfig.layers.forEach(function (layer) { composerRelay(layer, eventName); });
}

// A layer can ask for a blur on its own iframe element, so the layers behind it look
// frosted. The blur follows one of the layer's settings (for example a background style).
function composerApplyBackdrops() {
  composerConfig.layers.forEach(function (layer) {
    if (!layer.backdrop) return;
    var frame = composerFrame(layer);
    var setting = composerRead(layer.backdrop.property);
    var filter = layer.backdrop.filters[setting] || "none";
    frame.style.webkitBackdropFilter = filter;
    frame.style.backdropFilter = filter;
    frame.style.borderRadius = layer.backdrop.radius || "0";
  });
}

// A layer that loads after iCUE is ready still needs its first event.
composerConfig.layers.forEach(function (layer) {
  composerFrame(layer).addEventListener("load", function () {
    if (composerInitialized) composerRelay(layer, "onICUEInitialized");
  });
});

icueEvents = {
  onICUEInitialized: function () {
    composerInitialized = true;
    composerApplyBackdrops();
    composerRelayAll("onICUEInitialized");
  },
  onDataUpdated: function () {
    composerApplyBackdrops();
    composerRelayAll("onDataUpdated");
  },
  onUpdateRequested: function () {
    composerRelayAll("onUpdateRequested");
  }
};

composerApplyBackdrops();

// Runs first in every widget the editor shows: stands in for what iCUE gives a widget before its
// own scripts run (the iCUE object, the setting values and uniqueId). The editor then calls the
// widget's icueEvents, as the composed widget's runtime does on the device.
(function () {
  var layer = new URLSearchParams(location.search).get("layer") || "";
  var host = null;
  try { host = window.parent && window.parent.composerPreview; } catch (e) { host = null; }
  window.iCUE = host ? host.icue : { iCUELanguage: "en", fpsLimit: 30 };
  window.iCUE_initialized = true;
  window.uniqueId = "composer-preview-" + layer;
  var values = host ? host.values(layer) : {};
  for (var name in values) window[name] = values[name];
})();

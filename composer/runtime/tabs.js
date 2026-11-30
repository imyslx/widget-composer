// Composer tab bars: the buttons that pick which layer of a tab group shows. Used by the composed
// widget (runtime.js) and by the editor's preview, so both look and measure the same.
//
// A group: { x, y, width, height, position, align, buttons }
//   position: "top" or "bottom" (a row of buttons), or "side" (a column),
//   align:    "left" or "right" (where the buttons sit in a row; which side the column is on),
//   buttons:  "text", "icon", "both" (icon and text) or "dots".
// Each tab: { label, icon }, icon being { name } (one of the built-in icons) or { src } (a picture,
// such as the widget's own icon).
//
// Not strict mode and no newer syntax: this runs in iCUE's page as it is.
(function (root) {
  // Built-in icons: 24 x 24, drawn with lines in the text colour.
  var ICONS = {
    window: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    chart: '<path d="M5 20V11M11 20V5M17 20v-6M3 20h18"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18"/>',
    terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M13 15h4"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    gauge: '<path d="M4 18a8 8 0 1 1 16 0"/><path d="M12 18l4-6"/>',
    bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    star: '<path d="M12 3l2.6 5.6 6.1.7-4.5 4.1 1.2 6-5.4-3-5.4 3 1.2-6-4.5-4.1 6.1-.7z"/>',
    home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>'
  };

  function iconSvg(name) {
    var paths = ICONS[name] || ICONS.window;
    return '<svg viewBox="0 0 24 24" aria-hidden="true">' + paths + "</svg>";
  }

  // How thick the bar is across, in canvas px.
  function barSize(group) {
    if (group.position === "side") return group.buttons === "icon" || group.buttons === "dots" ? 64 : 180;
    return 52;
  }

  function barRect(group) {
    var s = barSize(group);
    if (group.position === "bottom") return { x: group.x, y: group.y + group.height - s, width: group.width, height: s };
    if (group.position === "side") {
      return group.align === "right"
        ? { x: group.x + group.width - s, y: group.y, width: s, height: group.height }
        : { x: group.x, y: group.y, width: s, height: group.height };
    }
    return { x: group.x, y: group.y, width: group.width, height: s };
  }

  // Where the tabs' layers go: the group without its bar.
  function contentRect(group) {
    var s = barSize(group);
    if (group.position === "bottom") return { x: group.x, y: group.y, width: group.width, height: group.height - s };
    if (group.position === "side") {
      return group.align === "right"
        ? { x: group.x, y: group.y, width: group.width - s, height: group.height }
        : { x: group.x + s, y: group.y, width: group.width - s, height: group.height };
    }
    return { x: group.x, y: group.y + s, width: group.width, height: group.height - s };
  }

  // The bar's element, with a button per tab; onSelect(index) is called when one is tapped.
  function build(group, tabs, onSelect) {
    var bar = document.createElement("div");
    bar.className = "ctabs ctabs-" + (group.position || "top") + " ctabs-" + (group.align || "left") + " ctabs-" + (group.buttons || "text");
    for (var i = 0; i < tabs.length; i++) {
      (function (index, tab) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "ctab";
        b.title = tab.label;
        if (group.buttons === "icon" || group.buttons === "both") {
          var icon = document.createElement("span");
          icon.className = "ctab-icon";
          if (tab.icon && tab.icon.src) {
            var img = document.createElement("img");
            img.src = tab.icon.src;
            img.alt = "";
            icon.appendChild(img);
          } else {
            icon.innerHTML = iconSvg(tab.icon && tab.icon.name);
          }
          b.appendChild(icon);
        }
        if (group.buttons !== "icon" && group.buttons !== "dots") {
          var text = document.createElement("span");
          text.className = "ctab-text";
          text.textContent = tab.label;
          b.appendChild(text);
        }
        b.addEventListener("click", function (e) {
          e.stopPropagation();
          onSelect(index);
        });
        bar.appendChild(b);
      })(i, tabs[i]);
    }
    return bar;
  }

  function setActive(bar, index) {
    for (var i = 0; i < bar.children.length; i++) {
      if (i === index) bar.children[i].classList.add("active");
      else bar.children[i].classList.remove("active");
    }
  }

  root.ComposerTabs = {
    icons: Object.keys(ICONS),
    iconSvg: iconSvg,
    barSize: barSize,
    barRect: barRect,
    contentRect: contentRect,
    build: build,
    setActive: setActive
  };
})(typeof globalThis !== "undefined" ? globalThis : this);

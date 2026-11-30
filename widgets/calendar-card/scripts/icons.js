"use strict";

// Weather icons in the style of the card's design: thin strokes, a warm sun, cool clouds.
// Each icon is drawn in a 32 x 32 box centered on (0, 0).
(function () {
  const SUN = "#efce91";
  const CLOUD_STROKE = "#b3c7d4";
  const RAIN = "#80badb";
  const SNOW = "#d6e4ee";

  const CLOUD = "M-12 3 Q-18 -5 -8 -8 Q-5 -17 5 -9 Q17 -9 15 2 Q15 6 8 6 H-8 Q-12 6 -12 3Z";

  let maskCount = 0;

  function n(value) {
    return Number(value.toFixed(3));
  }

  function sun() {
    let rays = "";
    for (let i = 0; i < 8; i++) {
      const angle = (Math.PI / 4) * i;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      rays += '<line x1="' + n(cos * 11) + '" y1="' + n(sin * 11) + '" x2="' + n(cos * 14) + '" y2="' + n(sin * 14) + '"/>';
    }
    return '<g stroke="' + SUN + '"><circle r="7"/>' + rays + "</g>";
  }

  // The fill comes from CSS (.cloud-body) so it can follow the background style.
  function cloud() {
    return '<path class="cloud-body" d="' + CLOUD + '" stroke="' + CLOUD_STROKE + '"/>';
  }

  const BODIES = {
    clear: sun,
    // The sun is cut out by the cloud shape, so it does not show through a see-through cloud.
    partly: function () {
      const id = "cloud-cut-" + (++maskCount);
      return '<mask id="' + id + '" maskUnits="userSpaceOnUse" x="-16" y="-16" width="32" height="32">'
        + '<rect x="-16" y="-16" width="32" height="32" fill="#fff"/>'
        + '<path d="' + CLOUD + '" fill="#000" stroke="#000" stroke-width="2"/>'
        + "</mask>"
        + '<circle cx="-7" cy="-6" r="8" stroke="' + SUN + '" mask="url(#' + id + ')"/>'
        + cloud();
    },
    cloudy: cloud,
    fog: function () {
      return '<path d="M-13 -5 H11 M-11 1 H13 M-13 7 H9" stroke="' + CLOUD_STROKE + '"/>';
    },
    rain: function () {
      return cloud() + '<path d="M-8 10 l-3 5 M0 10 l-3 5 M8 10 l-3 5" stroke="' + RAIN + '"/>';
    },
    snow: function () {
      return cloud()
        + '<g fill="' + SNOW + '"><circle cx="-8" cy="11.5" r="1.4"/><circle cx="0" cy="13.5" r="1.4"/><circle cx="8" cy="11.5" r="1.4"/></g>';
    },
    thunder: function () {
      return cloud() + '<path d="M1 8 L-3 12.5 H1 L-2 16" stroke="' + SUN + '"/>';
    }
  };

  // Open-Meteo uses WMO weather codes.
  function kindFromCode(code) {
    const c = Number(code);
    if (!Number.isFinite(c)) return "";
    if (c === 0) return "clear";
    if (c === 1 || c === 2) return "partly";
    if (c === 3) return "cloudy";
    if (c === 45 || c === 48) return "fog";
    if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return "rain";
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return "snow";
    if (c >= 95 && c <= 99) return "thunder";
    return "cloudy";
  }

  // strokeWidth is in icon units; the big icon passes a thinner value so it scales to 2 px.
  function svg(code, strokeWidth) {
    const kind = kindFromCode(code);
    if (!kind) return "";
    return '<svg viewBox="-16 -16 32 32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
      + '<g fill="none" stroke-width="' + strokeWidth + '" stroke-linecap="round" stroke-linejoin="round">'
      + BODIES[kind]()
      + "</g></svg>";
  }

  window.WeatherIcons = { kindFromCode: kindFromCode, svg: svg };
})();

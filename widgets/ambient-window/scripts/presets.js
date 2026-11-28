/* Ambient Window: the mix the widget starts from.
 *
 * A mix is the master volume, the volume of each sound (0..100) and the settings of each sound
 * (0..1, see the generators in sounds.js). The sound lab can load it and copy a new one out.
 */
(function (root) {
  "use strict";

  // The user's mix from the sound lab (2026-11-29): a campfire with a soft wash of rain and a
  // little wind.
  const INITIAL_MIX = {
    master: 80,
    volumes: { rain: 25, fire: 50, white: 0, wind: 17, thunder: 0 },
    params: {
      rain: { density: 0, wash: 0.31, plink: 0, brightness: 0.55 },
      fire: { roar: 0.25, puff: 0.8, hiss: 0, crackle: 0.22, tone: 0.51, pops: 0.75, fizz: 0.25 },
      white: { tone: 0.4 },
      wind: { strength: 0.6, gust: 0.6 },
      thunder: { often: 0.4, distance: 0.6 }
    }
  };

  const api = { INITIAL_MIX };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.AmbientPresets = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);

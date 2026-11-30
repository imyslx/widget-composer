"use strict";

/* Now Playing's line to iCUE's media plugin.
 *
 * iCUE gives a widget that asks for it (manifest "required_plugins") an object,
 * plugins.Mediadataprovider, about what is playing on the PC (any app that tells Windows, such as
 * a browser or a music app). Its getters take a request id first, and the answer comes back later
 * through its asyncResponse signal with that id; it announces changes (songNameChanged,
 * artistChanged, albumChanged, thumbnailChanged, isPlayingChanged); and triggerPlayPause(),
 * triggerNextTrack() and triggerPreviousTrack() work the player. The thumbnail comes as a data:
 * address.
 *
 * Inside the Composer the card is in an iframe, and iCUE puts the object on the page holding it
 * only, so the card uses that one, with request ids of its own.
 *
 * NowPlayingMedia.start(onChange) calls onChange({ title, artist, album, playing, thumbnail })
 * whenever something changes, and gives back { playPause, next, previous }.
 */
window.NowPlayingMedia = (function () {
  const ANSWER_TIMEOUT_MS = 5000;
  const LOOK_AGAIN_MS = 1000;
  const READ_AGAIN_MS = 5000;   // as well as the change signals, in case one is missed
  const SETTLE_MS = 150;        // changes come in a burst (title, artist, picture): read once after

  function findPlugin() {
    const pages = [window];
    try {
      if (window.parent && window.parent !== window) pages.push(window.parent);
    } catch (e) {
      // a parent from elsewhere: not the Composer
    }
    for (const page of pages) {
      try {
        const plugin = page.plugins && page.plugins.Mediadataprovider;
        if (plugin && plugin.asyncResponse) return plugin;
      } catch (e) {
        // not readable
      }
    }
    return null;
  }

  function makeAsk(plugin) {
    const waiting = new Map();
    let nextId = 1000 + Math.floor(Math.random() * 1000000) * 1000;
    plugin.asyncResponse.connect(function (id, value) {
      const w = waiting.get(String(id));
      if (!w) return;
      waiting.delete(String(id));
      clearTimeout(w.timer);
      w.resolve(value);
    });
    return function ask(method) {
      return new Promise(function (resolve, reject) {
        const id = nextId++;
        const timer = setTimeout(function () {
          waiting.delete(String(id));
          reject(new Error("no answer to " + method));
        }, ANSWER_TIMEOUT_MS);
        waiting.set(String(id), { resolve: resolve, timer: timer });
        try {
          plugin[method](id);
        } catch (e) {
          clearTimeout(timer);
          waiting.delete(String(id));
          reject(e);
        }
      });
    };
  }

  function start(onChange) {
    let plugin = null;
    let ask = null;
    let settleTimer = null;
    let reading = false;
    let last = { title: "", artist: "", album: "", playing: false, thumbnail: "" };

    function read() {
      if (!ask || reading) return;
      reading = true;
      Promise.all([ask("getSongName"), ask("getArtist"), ask("getAlbum"), ask("getIsPlaying")])
        .then(function (r) {
          const next = {
            title: String(r[0] || "").trim(),
            artist: String(r[1] || "").trim(),
            album: String(r[2] || "").trim(),
            playing: r[3] === true || r[3] === "true",
            thumbnail: last.thumbnail
          };
          // the picture is large: read it again only for another song
          const sameSong = next.title === last.title && next.artist === last.artist;
          return (sameSong && last.thumbnail ? Promise.resolve(last.thumbnail) : ask("getThumbnail")).then(function (picture) {
            next.thumbnail = typeof picture === "string" ? picture : "";
            return next;
          }, function () {
            return next;
          });
        })
        .then(function (next) {
          const changed = Object.keys(next).some(function (k) { return next[k] !== last[k]; });
          last = next;
          if (changed) onChange(next);
        })
        .catch(function () {
          // no answer this time: the next read tries again
        })
        .then(function () {
          reading = false;
        });
    }

    function readSoon() {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(read, SETTLE_MS);
    }

    function look() {
      plugin = findPlugin();
      if (!plugin) {
        setTimeout(look, LOOK_AGAIN_MS);
        return;
      }
      ask = makeAsk(plugin);
      ["songNameChanged", "artistChanged", "albumChanged", "thumbnailChanged", "isPlayingChanged"].forEach(function (name) {
        if (plugin[name] && typeof plugin[name].connect === "function") {
          plugin[name].connect(function () {
            if (name === "thumbnailChanged") last.thumbnail = ""; // read the picture again
            readSoon();
          });
        }
      });
      read();
      setInterval(read, READ_AGAIN_MS);
    }

    function press(method) {
      return function () {
        if (!plugin || typeof plugin[method] !== "function") return false;
        try {
          plugin[method]();
        } catch (e) {
          return false;
        }
        // the player answers after a moment
        setTimeout(read, 300);
        setTimeout(read, 1200);
        return true;
      };
    }

    look();
    return { playPause: press("triggerPlayPause"), next: press("triggerNextTrack"), previous: press("triggerPreviousTrack") };
  }

  return { start: start };
})();

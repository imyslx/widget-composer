"use strict";

/* The PC Status card's line to iCUE's sensors.
 *
 * iCUE gives a widget that asks for it (manifest "required_plugins") an object,
 * plugins.Sensorsdataprovider. Each question to it takes a request id first, and the answer comes
 * back later through its asyncResponse signal with that id. It also announces changed values
 * (sensorValueChanged) and new sensors (sensorAdded), so nothing has to be read again and again.
 *
 * Inside the Composer the card is in an iframe, and iCUE puts the object on the page holding it
 * only, so the card uses that one. Several cards can share it: each starts its request ids at a
 * random number, so they do not take each other's answers.
 *
 * PcSensors.start({ onList(sensors), onValue(id, value) }), where a sensor is
 * { id, name, device, type, kind, units, value }.
 */
window.PcSensors = (function () {
  const ANSWER_TIMEOUT_MS = 5000;
  const LOOK_AGAIN_MS = 1000;   // while the sensors are not there yet
  const LIST_AGAIN_MS = 3000;   // after new sensors are announced (they come in a burst)

  function findPlugin() {
    const pages = [window];
    try {
      if (window.parent && window.parent !== window) pages.push(window.parent);
    } catch (e) {
      // a parent from elsewhere: not the Composer
    }
    for (const page of pages) {
      try {
        const plugin = page.plugins && page.plugins.Sensorsdataprovider;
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
    return function ask(method, ...args) {
      return new Promise(function (resolve, reject) {
        const id = nextId++;
        const timer = setTimeout(function () {
          waiting.delete(String(id));
          reject(new Error("no answer to " + method));
        }, ANSWER_TIMEOUT_MS);
        waiting.set(String(id), { resolve: resolve, timer: timer });
        try {
          plugin[method](id, ...args);
        } catch (e) {
          clearTimeout(timer);
          waiting.delete(String(id));
          reject(e);
        }
      });
    };
  }

  function asList(raw) {
    if (typeof raw === "string") {
      try {
        return JSON.parse(raw);
      } catch (e) {
        return raw.split(",").filter(Boolean);
      }
    }
    return Array.prototype.slice.call(raw || []);
  }

  function start(handlers) {
    let plugin = null;
    let ask = null;
    let listTimer = null;

    function list() {
      return ask("getAllSensorIds").then(function (raw) {
        const ids = asList(raw);
        if (!ids.length) throw new Error("no sensors yet");
        return Promise.all(ids.map(function (id) {
          return Promise.all([
            ask("getSensorName", id), ask("getSensorDeviceName", id), ask("getSensorType", id),
            ask("getSensorKind", id), ask("getSensorUnits", id), ask("getSensorValue", id)
          ]).then(function (r) {
            return { id: id, name: r[0], device: r[1], type: r[2], kind: r[3], units: r[4], value: r[5] };
          }, function () {
            return null;
          });
        }));
      }).then(function (sensors) {
        handlers.onList(sensors.filter(Boolean));
      });
    }

    function listAgainSoon() {
      clearTimeout(listTimer);
      listTimer = setTimeout(function () {
        list().catch(listAgainSoon);
      }, LIST_AGAIN_MS);
    }

    function look() {
      plugin = findPlugin();
      if (!plugin) {
        setTimeout(look, LOOK_AGAIN_MS);
        return;
      }
      ask = makeAsk(plugin);
      plugin.sensorValueChanged.connect(function (id, value) {
        handlers.onValue(id, value);
      });
      if (plugin.sensorAdded) plugin.sensorAdded.connect(listAgainSoon);
      // the plugin may not answer until it is initialized, and the sensors service may come later
      (function first() {
        list().catch(function () {
          setTimeout(first, LOOK_AGAIN_MS);
        });
      })();
    }

    look();
  }

  return { start: start };
})();

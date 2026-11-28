// Location search for the "Location" setting (search-combobox).
//
// iCUE calls these functions from its settings panel, which is not the widget page.
// The bundled weather widget uses XMLHttpRequest and plain string URLs there, so this
// file sticks to the same small feature set (no fetch, URLSearchParams or async/await).

const SEARCH_URL = "https://geocoding-api.open-meteo.com/v1/search";

// iCUE stops settings expressions that run too long. Keep the whole lookup well below that.
const LOOKUP_TIMEOUT_MS = 8000;

// Returned as the default when no location can be found. The widget treats it as "not set".
const NO_LOCATION = [0, ""];

function languageCode() {
    if (typeof iCUE !== "undefined" && iCUE && iCUE.iCUELanguage) {
        return String(iCUE.iCUELanguage).slice(0, 2).toLowerCase();
    }
    return "en";
}

function requestJson(url, timeoutMs) {
    return new Promise(function (resolve) {
        if (timeoutMs <= 0) {
            resolve(null);
            return;
        }
        const xhr = new XMLHttpRequest();
        let done = false;
        function finish(value) {
            if (!done) {
                done = true;
                resolve(value);
            }
        }
        xhr.open("GET", url, true);
        xhr.timeout = timeoutMs;
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) {
                return;
            }
            if (xhr.status !== 200) {
                finish(null);
                return;
            }
            try {
                finish(JSON.parse(xhr.responseText));
            } catch (error) {
                finish(null);
            }
        };
        xhr.onerror = function () { finish(null); };
        xhr.ontimeout = function () { finish(null); };
        xhr.send();
    });
}

function searchPlaces(name, countryCode, timeoutMs) {
    const query = String(name || "").trim();
    if (query.length < 2) {
        return Promise.resolve([]);
    }
    let url = SEARCH_URL
        + "?name=" + encodeURIComponent(query)
        + "&count=10"
        + "&format=json"
        + "&language=" + encodeURIComponent(languageCode());
    if (countryCode) {
        url += "&countryCode=" + encodeURIComponent(countryCode);
    }
    return requestJson(url, timeoutMs).then(function (data) {
        return data && Array.isArray(data.results) ? data.results : [];
    });
}

function displayName(place) {
    const parts = [place.name];
    if (place.admin1 && place.admin1 !== place.name) {
        parts.push(place.admin1);
    }
    if (place.country) {
        parts.push(place.country);
    }
    return parts.join(", ");
}

function distance(a, b) {
    return Math.abs(a.latitude - b.latitude) + Math.abs(a.longitude - b.longitude);
}

// data-values: called with the text typed in the search box.
export function search(query) {
    return searchPlaces(query, "", LOOKUP_TIMEOUT_MS).then(function (places) {
        return places.map(function (place) {
            return { key: place.id, value: displayName(place) };
        });
    });
}

// data-default: the place closest to the location iCUE reports for this PC.
// iCUE.defaultLocation is what the bundled weather widget uses; it is not in the public docs.
export function getDefault() {
    const deadline = Date.now() + LOOKUP_TIMEOUT_MS;
    return Promise.resolve()
        .then(function () {
            if (typeof iCUE === "undefined" || !iCUE || typeof iCUE.defaultLocation !== "function") {
                return NO_LOCATION;
            }
            const raw = iCUE.defaultLocation(deadline - Date.now());
            if (!raw) {
                return NO_LOCATION;
            }
            const here = JSON.parse(raw);
            return searchPlaces(here.name, here.countryCode, deadline - Date.now()).then(function (places) {
                if (places.length === 0) {
                    return NO_LOCATION;
                }
                let best = places[0];
                for (let i = 1; i < places.length; i++) {
                    if (distance(here, places[i]) < distance(here, best)) {
                        best = places[i];
                    }
                }
                return [best.id, displayName(best)];
            });
        })
        .catch(function () {
            return NO_LOCATION;
        });
}

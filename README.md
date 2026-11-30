# Widgets and Composer

[日本語](README.ja.md)

iCUE 5 HTML widgets for the CORSAIR XENEON EDGE (the 2560 x 720 touch screen), and a composer that
puts several widgets together into one.

| | What it is |
|---|---|
| [Ambient Window](#ambient-window) | A large clock and ambient sounds you can mix (rain, fire, wind, thunder, white noise) |
| [Calendar Card](#calendar-card) | The date, the weather forecast and your next event on a glass card |
| [PC Status](#pc-status) | CPU, memory, fan, GPU, FPS and video memory at a glance |
| [Now Playing](#now-playing) | What plays on the PC, with play, pause and skip buttons |
| [Widget Composer](#widget-composer) | Puts several widgets (and web pages) into one widget, placed freely on the screen |
| [Sound Lab](#sound-lab) | A page to hear and tune Ambient Window's sounds |

Made and checked on Windows with iCUE 5.54 and a XENEON EDGE. The slots of the XENEON EDGE are
S 840 x 344, M 840 x 696, L 1688 x 696 and XL 2536 x 696.

## Installing a widget

1. Make the package with [icuewidget-cli](https://www.npmjs.com/package/icuewidget-cli):

   ```sh
   npm install -g icuewidget-cli
   icuewidget package widgets/ambient-window -o dist/ambient-window.icuewidget
   icuewidget package widgets/calendar-card -o dist/calendar-card.icuewidget
   icuewidget package widgets/pc-status -o dist/pc-status.icuewidget
   icuewidget package widgets/now-playing -o dist/now-playing.icuewidget
   ```

2. Import the `.icuewidget` file into iCUE and place the widget on a XENEON EDGE slot.

## Ambient Window

A large clock over iCUE's own background (an image or a video), with ambient sounds.

- The sounds are made in real time with Web Audio; there are no audio files. Tap anywhere to
  start them (iCUE needs a tap before a widget may play sound).
- The mixer (the button at the bottom right) has a slider for each sound, a master volume, mute,
  and presets: FOREST CAMP, RAINY TARP, RAINY STUDY, WINTER CABIN and FOCUS. The mix is kept for
  each placed widget.
- Settings in iCUE:
  - **Sound**: Ambient Sound on or off. When it is off, the mixer is hidden.
  - **Scene**: where the scene card goes (top right, bottom left, or hidden).
  - **Clock**: show the clock, 24 h or 12 h, show the date, show the weekday.

## Calendar Card

The date, the weekday, the month and year, the weather now with today's high and low, and the
forecast (7 days on wide slots, 5 on narrow ones).

- **Next event**: the next event in your calendars, just above the forecast ("NEXT 14:00 Weekly
  sync in 25 min"), or tomorrow's first event when none is left today. All-day events are left
  out. It needs the [calendar companion](#calendar-companion) running on the same PC; when it is
  not running, the line says so.
- **Event chime**: a short two-note chime at the start of the next event, or 1, 3, 5, 10 or 15
  minutes before it. It is off until you choose a time; choosing one plays it once, so you hear
  what it sounds like.
- **Alert highlight**: from the chime until the event starts, the card stands out in one of three
  ways. *Orange Flash*: the background flashes orange three times, then the event's line stays on
  an orange band. *Light Around the Edge*: a light runs three times around the card's edge, then
  the edge stays orange. *Event Up Top*: the date and the weather give way to the event in large
  type. Only the first few seconds move. Choosing one shows it for six seconds.
- Settings in iCUE: the location (search by city), °C or °F, the background style (Opaque,
  Balanced, Rich or Light glass), Show Next Event, Calendar Links (iCal), Event Chime, and Alert
  Highlight.
- Weather data by [Open-Meteo.com](https://open-meteo.com/) (no API key needed).

### Calendar companion

iCUE's widgets cannot read a calendar's iCal link themselves (calendar services do not let other
pages read them), so a small Node.js program on the same PC reads the links for the card:
[companions/calendar](companions/calendar). It also tells the [PC Status](#pc-status) card how
much memory is in use.

1. Install [Node.js](https://nodejs.org/) 18 or later, then:

   ```sh
   cd companions/calendar
   npm install
   npm run autostart
   ```

   `npm run autostart` puts a shortcut in Windows' Startup folder, so the companion starts, with
   no window, each time you sign in, and it starts the companion now. `npm run status` shows
   whether it is running, and `npm run autostart:off` takes the shortcut away and stops it. To run
   it in a terminal instead: `npm start`. After updating the files, run `npm run autostart:off`
   and `npm run autostart` again.
2. Copy your calendar's iCal link. In Google Calendar: Settings, your calendar under "Settings for
   my calendars", then "Secret address in iCal format" under "Integrate calendar".
3. Paste it into the card's **Calendar Links (iCal)** setting. For more than one calendar, separate
   the links with spaces.

The secret link lets anyone who has it read your calendar, so keep it out of screenshots and
shared files. The companion:

- listens on this PC only (127.0.0.1, port 47615),
- answers only iCUE's widgets and pages on this PC,
- reads only http(s) links to hosts on the internet (not this PC or your local network),
- reads each calendar at most every 5 minutes, and never writes the links to its log
  (`%USERPROFILE%\.widget-composer-calendar\server.log`).

Repeating events, their exceptions and time zones are read with
[ical.js](https://github.com/kewisch/ical.js) (MPL-2.0), which `npm install` downloads.

## PC Status

Six tiles, CPU / MEMORY / FAN over GPU / FPS / VRAM: each a large number, a line under it, and the
last minute drawn behind.

- **CPU**: the load; below, the package temperature and the hottest core's.
- **MEMORY**: the memory in use; below, in GB. iCUE's sensors do not give it to widgets, so it
  comes from the [calendar companion](#calendar-companion); without the companion, the tile says so.
- **FAN**: one of the board's fans; below, the range of the others. iCUE does not say which fan is
  the CPU's, so choose the one shown large in the settings (Fan Shown Large).
- **GPU**: the load; below, the temperature.
- **FPS**: the frame rate while a game runs, and the time a frame takes.
- **VRAM**: the video memory in use.
- Settings in iCUE: the background style (as on the Calendar Card) and Fan Shown Large.
- The values come from iCUE's sensors, which iCUE reads with its Windows service "Corsair
  CpuIdService". If every sensor shows as unavailable in iCUE, check that the service's startup
  type is not Disabled (iCUE's own is Manual), then quit iCUE and start it again.
- iCUE gives widgets a chosen set of its sensors; power draw, for one, is not among them.

## Now Playing

A remote for what plays on the PC: the picture, the title and the artist, and buttons for the
previous track, play or pause, and the next track. The music keeps playing where it is (a browser,
a music app); anything that shows in Windows' media controls shows here.

- From iCUE's media plugin, which also works the player; no companion is needed.
- The picture's frame takes the picture's shape: square for an album, 16:9 for a video.
- Settings in iCUE: the background style (as on the Calendar Card).

## Widget Composer

iCUE places each widget in its own slot. The Composer puts several widgets into **one** widget,
where each can be anywhere, any size, in front of or behind the others. It runs in your browser:
nothing you load is uploaded.

**Open the editor:** https://imyslx.github.io/widget-composer/composer/editor/ (or run it yourself,
see below).

1. **Load widgets**: an `.icuewidget` package or a widget folder (or drop them on the page).
   Widgets installed in iCUE are in `%APPDATA%\Corsair\CUE5\html_widgets`. Loading a newer
   version of a widget moves the layers that use it to the new one.
2. **Add layers** and place them on the slot (S, M, L or XL): drag to move, drag a corner or a
   side to resize. Layers snap to 8 px (hold Alt to place freely) and keep their width to height
   ratio (turn off "Keep ratio", or hold Shift). Set each layer's order, opacity, whether it takes
   taps, and its starting settings.
   - **+ Web page** adds a layer that shows a web page by its address, like iCUE's own iFrame
     widget. A YouTube address (a video, a playlist, shorts or live) plays through a small page on
     this project's GitHub Pages ([composer/youtube](composer/youtube/index.html)), as iCUE's
     pages cannot show YouTube's player themselves (it says "Error 153").
   - **Allow outside** lets a layer stick out of the slot, to show only a part of it.
   - **Content**: a layer (or a tab) is laid out again at its box's size (Resize), or drawn at a
     content size you set and zoomed to fit its box (Scale), so it keeps its look at any size.
   - **Make a tab group** turns a layer into a tab group: layers added to it share its place,
     and a bar of buttons picks which one shows (the others keep running). The bar goes at the
     top, the bottom or a side, aligned left or right, with text, icons, both, or dots; each tab
     has its own label and icon (the widget's own, or a built-in one). The tab last picked comes
     back when iCUE starts again.
3. **Background** (optional): an image or a WebM video behind all layers. It goes in the package;
   in iCUE, the composed widget's Background setting can replace it.
4. **Export .icuewidget** (an author and a description are needed), import it into iCUE and place
   it on the slot size you chose.

The loaded widgets, the layout and the background are kept in the browser. **Save** and **Open**
write and read the layout as a file.

### How it works

Each layer is an iframe on the composed widget's page; the widgets' own files are copied as they
are. iCUE calls only the top page's events, so the composed widget passes iCUE's data and events
on to each layer. Each layer's settings are renamed `<layer>__<name>` (so even two copies of the
same widget do not clash) and grouped as "<widget> - <group>" in iCUE's settings. The manifests'
permissions are merged, and a web page's host is added to them.

[composer/cli.mjs](composer/cli.mjs) composes a layout file from the command line
(`node composer/cli.mjs <layout.json>`); [composer/examples/desk.json](composer/examples/desk.json)
is an example.

### Limits

- iCUE's widgets play video only as **WebM (VP8 or VP9)**. An H.264 mp4 does not play in a widget
  (iCUE's own screen background does play it), so convert it first, for example with
  `ffmpeg -i in.mp4 -c:v libvpx-vp9 -crf 30 -b:v 0 -an out.webm`.
- Widgets built into iCUE (Notifications, iFrame and the like) are not HTML widgets and cannot be
  loaded. Use a web page layer instead of the iFrame widget.
- CORSAIR's standard HTML widgets use shared files outside their own folder, and are not
  supported yet.
- iCUE's plugins (such as its sensors) are on the composed widget's page only. A layer that reads
  them from there works (PC Status does); a layer that waits for a plugin's own events gets none.
- A layer made larger gives the widget or page more room; to zoom its content instead, set its
  Content to Scale.
- All layers run with one origin, as they do together in iCUE. Load only widgets you trust.

### Running the editor yourself

The editor needs a web server (its previews use a service worker). From this folder:

```sh
python -m http.server 8000
```

then open http://localhost:8000/composer/editor/.

## Sound Lab

[tools/sound-lab/index.html](tools/sound-lab/index.html) plays Ambient Window's sounds and has a
slider for every setting of every sound (the page is in Japanese). The scripts next to it measure
the sounds (`node tools/sound-lab/profile.mjs`, `check-levels.mjs`, `check-bands.mjs`).

## Notes

- Not affiliated with or endorsed by CORSAIR. CORSAIR, iCUE and XENEON are trademarks of CORSAIR.
- The Composer includes no one else's widgets: you load your own copies. Other widgets keep their
  own licenses and terms, which may not allow changing or sharing them. Compose them for your own
  use.

## License

[MIT](LICENSE)

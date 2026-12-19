# Prayer Timer

A prayer timer and reminder that lives in the Omarchy shell bar. Every
prayer time is set by hand to match the local mosque timetable. There is
no astronomy, no calculation method, no location lookup, no remote
calendar, and no network access.

The bar shows a mosque glyph, the next prayer, and the countdown to it:

```
[mosque] Maghrib 42m
```

Left click opens today's list (past prayers dimmed, the next one
highlighted). Right click opens settings directly. The widget turns to
the urgent bar color in the pre alarm window and at the prayer time.

## Install

The plugin folder in this repo is copied into the Omarchy plugins
directory (a symlink there is rejected by `omarchy plugin validate`, so
copy rather than link):

```bash
mkdir -p ~/.config/omarchy/plugins/aaj.prayer-timer
rsync -a --exclude .git --exclude SPEC.md --exclude tests/ \
  ./ ~/.config/omarchy/plugins/aaj.prayer-timer/

omarchy plugin validate ~/.config/omarchy/plugins/aaj.prayer-timer
omarchy bar put aaj.prayer-timer --section right
```

After changing code in this repo, copy the changed files over the same
way. Saving a file under the plugin folder reloads the plugin; use
`omarchy-shell shell reloadPlugins` only if a change does not apply. No
desktop session restart is needed, and nothing under
`/usr/share/omarchy` is ever edited.

To remove it, take the widget off the bar and delete
`~/.config/omarchy/plugins/aaj.prayer-timer/` (and, if you want a clean
slate, `~/.local/state/omarchy/prayer-timer/`).

## Setting the mosque times

Right-click the widget (or use Settings in the popup) and fill in each
time in 24-hour `HH:MM` form: Fajr, Sunrise, Dhuhr, Friday Dhuhr, Asr,
Maghrib, Isha. Changes save as you confirm each field, and the bar
updates immediately.

Sensible placeholder defaults (Fajr 05:30, Dhuhr 13:00, Asr 16:00,
Maghrib 18:15, Isha 20:00) are in place until you set your mosque's
times. Expect to change all of them.

## Alerts

Each loaded prayer can raise two alerts:

- a **pre alarm** `preMinutes` before the prayer (default 10, 0 to 60):
  a desktop notification naming the prayer and the minutes left;
- an **at-time alert** at the prayer time: a desktop notification naming
  the prayer, at critical urgency.

Toggles in settings: a global pre alarm toggle plus its minutes field, a
global at-time toggle, a sound toggle, and one `Alerts` switch per prayer
in the times list. Switching a single prayer off silences both of its
alerts (it still counts down in the bar and the popup). A pre alarm of 0
minutes means no pre alarm. Notifications are sent with
`omarchy-notification-send` as an argv, never through a shell string.

Sound has no option in `omarchy-notification-send`, so when sound is on
(default) the alerts also play the fixed system bell
(`/usr/share/sounds/freedesktop/stereo/bell.oga` with `paplay`). Sound
can be turned off in settings.

### Fire-once rules

- Every alert fires at most once per prayer per day. Fired keys
  (`YYYY-MM-DD|prayer|pre`, or `...|at`) persist in
  `~/.local/state/omarchy/prayer-timer/fired.json`, so a shell reload, a
  settings edit, or a clock change backwards does not refire an alert
  that already fired. Editing a prayer time after its alert fired does
  not refire it either: the key is the date, prayer, and kind, not the
  time.
- If the shell was asleep, off, or reloads just after an alert moment,
  the alert still fires when the shell returns, but only within a
  2-minute grace window. Coming back later than that never fires a stale
  alert hours afterwards; that day's alert is simply missed.
- On a multi-monitor bar only the first live instance of the widget
  sends alerts, so a prayer cannot notify once per screen. Sunrises
  never alert (Sunrise has no alerts switch).

## Decisions

Recorded from the open questions in `SPEC.md`:

1. **Countdown format.** Whole minutes under an hour (`42m`), hours and
   minutes at or above an hour (`1h 12m`, `2h 5m`), and minutes:seconds
   in the final minute (`0:42`). At the prayer time the label reads
   `now` for that minute. The widget ticks once a second only in the
   final minute (and while a prayer is due); otherwise it recomputes on
   minute boundaries.
2. **Sound.** Fixed freedesktop bell via `paplay` when the sound toggle
   is on, as described above.
3. **Settings persistence.** Times and toggles live in this widget's own
   entry in `~/.config/omarchy/shell.json`, written back with
   `bar.shell.updateEntryInline`, the same mechanism the clock and
   elsewhen widgets use. Only the fired-alerts log uses a state file
   (12-ish keys a day in shell.json would reload the bar layout for no
   reason).
4. **Sunrise.** Optional, off by default. When shown it appears in the
   popup list between Fajr and Dhuhr, dimmed once past, never highlighted
   as the next prayer, never a countdown target, and it never alarms.
5. **Right click** opens settings directly; left click opens today's
   list. Middle click does nothing.
6. **Friday.** The Friday Dhuhr (Jumu'ah) override is off by default.
   When on, it replaces only Dhuhr's time on Fridays, in the popup list
   (tagged `Jumu'ah`), in the countdown, and in its alerts.

## Previews and tests

Render the widget without touching the running bar. The widget has
preview-only properties, `previewFrozen` (bool) and `previewNowMs`
(epoch milliseconds), that hold it at a fixed moment; alerts never fire
while frozen. Replace the timestamps with the moments you want:

```bash
# Normal countdown
omarchy agent look plugin ~/.config/omarchy/plugins/aaj.prayer-timer \
  --set previewFrozen=true --set previewNowMs=1797073200000

# Warning window: 9 minutes before Maghrib, urgent color
omarchy agent look plugin ~/.config/omarchy/plugins/aaj.prayer-timer \
  --set previewFrozen=true --set previewNowMs=1797077160000

# Due: exactly Maghrib
omarchy agent look plugin ~/.config/omarchy/plugins/aaj.prayer-timer \
  --set previewFrozen=true --set previewNowMs=1797077700000
```

Note: `omarchy agent look plugin` grabs only the bar strip, so a
`PopupCard` (a separate layer window) does not appear in the printed
image even though `--set popupOpen=true` / `--set settingsOpen=true`
loads it without QML errors. To see the popup itself, put the widget on
the bar and click it, or host it in a preview window and screenshot the
screen while it is open.

The pure time logic lives in `Model.js` and is tested offline:

```bash
node tests/model-test.js
```

The tests cover next-prayer selection, the midnight wrap to tomorrow's
Fajr, countdown and tick formatting, the Friday override (including its
pre alarm), and fire-once alert decisions including the grace window,
the toggles, and fired-key pruning.

## Files

- `BarWidget.qml`: the bar widget, today popup, settings popup, alerts.
- `Model.js`: pure, node-testable prayer and alert logic.
- `manifest.json`: plugin manifest (`aaj.prayer-timer`, bar widget).
- `i18n/en.json`: English strings (the catalog fallback for other
  languages until translations are added).
- `tests/model-test.js`: logic tests (`node tests/model-test.js`).

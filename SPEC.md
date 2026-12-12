# Prayer Timer for the Omarchy Bar

A prayer timer and reminder that lives in the Omarchy shell bar. All prayer
times are set by hand by the user to match the local mosque timetable. There
is deliberately no astronomy, no calculation method, no location lookup, no
remote calendar, and no network access. Calculated prayer calendars never
match this mosque, which is why this app exists.

## What it is

An Omarchy shell plugin (a bar widget) in QML, following the Omarchy plugin
conventions in the omarchy-make-plugin skill. Plugin id: `aaj.prayer-timer`.
The plugin source lives in this repo. Installation means copying or linking
the plugin folder to `~/.config/omarchy/plugins/aaj.prayer-timer/` and
putting the widget on the bar with `omarchy bar put aaj.prayer-timer`.

Study the built-in shell plugins under `/usr/share/omarchy/shell/plugins/`
(read only) for widget, popup, settings, and persistence patterns before
writing code. Also read the reference widgets: the clock plugin for time and
date handling, and a widget with a PopupCard for the click popup.

## Prayers

Five obligatory prayers, in order: Fajr, Dhuhr, Asr, Maghrib, Isha.
Sunrise is optional and display only: include it in settings behind a toggle,
default off, and never fire an alarm for it.

Each prayer has its own manually set time of day (HH:MM, 24 hour internally).
The user will fill in the mosque times. Ship sensible placeholder defaults so
the widget works out of the box, clearly editable in settings.

Friday: offer an optional Friday override time for Dhuhr, used only on
Fridays (Jumu'ah at the mosque is earlier). Default off.

## Bar widget

Small, in the right section of the bar by default. It shows:

1. A Nerd Font glyph (find a suitable `md-` glyph, for example a mosque or
   timer glyph, and copy the character as the built-in widgets do).
2. The next prayer name.
3. How long until it: compact text such as `42m`, `1h 12m`, or minutes:seconds
   in the final minute. Decide one format and keep it short enough for the bar.

States:

1. Normal: neutral colors.
2. Warning: within the pre alarm window (default 10 minutes before the
   prayer), the widget turns `active: true` so it draws in the urgent color.
3. Due: at the prayer time, urgent styling plus the at-time alert.
4. After the last prayer of the day, the next prayer is tomorrow's Fajr.
   Around midnight the widget must roll over correctly.

Drive the countdown with a QML Timer. Update every second only while a
countdown is displayed; keep the widget cheap when idle. Never name a QML
property `state`, `visible`, `enabled`, `width`, or `opacity`.

## Click popup

Left click opens a PopupCard anchored to the widget:

1. Today list: every prayer with its set time. The next prayer is highlighted,
   prayers already past are dimmed, Friday shows the Jumu'ah override time
   when it is enabled.
2. A countdown line for the next prayer.
3. A Settings control that opens the settings popup or panel described below.
4. Right click resets nothing destructive. Right click may open settings
   directly. Decide and document it in the README.

## Settings

A settings popup or keyboard panel opened from the popup (and from right
click) with:

1. One time field per prayer: Fajr, Dhuhr, Asr, Maghrib, Isha, plus optional
   Sunrise and the optional Friday Dhuhr override. Accept HH:MM input,
   validate it, and reject or correct invalid entries without crashing.
2. Per prayer toggles: pre alarm on or off, at-time alarm on or off.
   Simpler is acceptable in v1: one global pre alarm toggle and minutes
   field, plus per prayer on/off. Pick the simpler design that still lets
   the user silence a single prayer.
3. Pre alarm minutes, default 10, configurable (for example 0 to 60).
4. Sound on or off for alerts, and a sound choice if a clean mechanism
   exists on Omarchy. Research how built-in plugins and
   `omarchy-notification-send` handle sound before inventing one.
5. Save automatically on edit, or an explicit Save button. Persist across
   shell restarts using the same settings persistence the built-in plugins
   use (research it; do not invent a conflicting store). Settings must live
   in user config or state under the plugin's own folder, never in
   `/usr/share/omarchy`.

## Alerts

1. Pre alarm at (prayer time minus pre alarm minutes): desktop notification
   naming the prayer and the minutes remaining, plus sound if enabled.
2. At time alarm at the prayer time: desktop notification naming the prayer,
   plus sound if enabled.
3. Send notifications with the built-in mechanism, for example
   `root.bar.run("omarchy-notification-send '...' '...'")` as the built-in
   widgets do. Check what options that command offers for urgency and sound.
4. Fire each alert exactly once per prayer per day. Persist which alerts
   already fired (date plus prayer plus kind) so a shell reload, a settings
   edit, or a clock change does not refire them. If the shell was asleep or
   off at the alert moment, do not fire a stale alert hours later; at most
   fire the at-time alert if reconnected within a short grace window.
   Document the chosen rule.
5. Alerts are plain text. All dynamic text goes through PlainText text items
   or neutralized strings, per the plugin UI safety rules. No network, no
   downloaded content, no shell interpolation of user input.

## Logic that must be correct

Extract the next-prayer and alert logic so it can be reasoned about and
tested without the shell:

1. Given the current local datetime and the set times, find the next prayer
   today, or wrap to tomorrow's first prayer after Isha.
2. Given the current time, decide pre alarm and at-time firing, once each.
3. Friday override swaps only that day's Dhuhr time.
4. Times comparing correctly across midnight, and countdown formatting for
   seconds, minutes, and hours.

## Deliverables in this repo

1. The plugin source (QML, manifest JSON, i18n catalogs with English at
   least, following the plugin translation pattern).
2. README.md: what it does, install steps (copy or link into
   `~/.config/omarchy/plugins/aaj.prayer-timer/`, then
   `omarchy bar put aaj.prayer-timer`), how to set the mosque times, how
   alerts behave, and the screenshot or preview steps.
3. Tests or a documented manual test routine for the logic above. If the
   logic lives in a JS file, add a small node based test for next prayer,
   midnight wrap, Friday override, and fire-once alerts.

## Verification before calling it done

1. `omarchy plugin validate ~/.config/omarchy/plugins/aaj.prayer-timer`
   passes.
2. `omarchy agent look plugin ~/.config/omarchy/plugins/aaj.prayer-timer`
   renders cleanly with no QML errors. Use `--set` to preview each state:
   normal countdown, warning window, due, and the popup with today's list.
   Open the printed image and fix what looks wrong.
3. Put the widget on the bar and confirm it shows the next prayer from the
   placeholder times, and that editing a time in settings updates the bar.
4. Do not restart the desktop session. Saving plugin files reloads the
   plugin; use `omarchy-shell shell reloadPlugins` only if a change does
   not apply.
5. Never edit anything under `/usr/share/omarchy`.

## Out of scope for v1

1. Calculated prayer times, location detection, calendars, downloads.
2. Phone sync, widgets outside the Omarchy bar, a standalone app window.
3. Multiple mosques or schedules. One set of manual times, plus the Friday
   override.

## Open questions to decide while building, and record in the README

1. Countdown format in the bar (minutes only, or hours and minutes).
2. Sound mechanism and default sound.
3. Settings persistence location used by built-in plugins.
4. Whether Sunrise shows in the popup list when enabled.

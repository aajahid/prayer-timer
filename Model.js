// Pure prayer-time logic for the prayer timer widget.
// Everything here is Qt-free and takes Date objects, so it can be unit
// tested under node (tests/model-test.js); the QML owns translation,
// rendering, notifications, and persistence.
//
// Times are minutes after local midnight, as set by hand by the user to
// match the local mosque. There is deliberately no calculation here.

var MS_PER_DAY = 86400000
var GRACE_MS = 120000

var PRAYER_IDS = ["fajr", "dhuhr", "asr", "maghrib", "isha"]

// Placeholder defaults, chosen so the widget is useful before the user
// sets the mosque times in settings.
var DEFAULT_MINUTES = {
  fajr: 5 * 60 + 30,
  sunrise: 7 * 60,
  dhuhr: 13 * 60,
  fridayDhuhr: 12 * 60 + 30,
  asr: 16 * 60,
  maghrib: 18 * 60 + 15,
  isha: 20 * 60
}

var DEFAULT_PRE_MINUTES = 10
var MAX_PRE_MINUTES = 60

function defaultMinutes(prayerId) {
  return DEFAULT_MINUTES[prayerId]
}

function pad2(value) {
  var n = Number(value)
  return (n < 10 ? "0" : "") + n
}

// "HH:MM" (a single digit hour is accepted) to minutes after midnight, or
// null for anything that is not a real 24 hour clock time.
function parseTimeMinutes(value) {
  var text = String(value === undefined || value === null ? "" : value).replace(/^\s+|\s+$/g, "")
  var match = /^(\d{1,2}):(\d{2})$/.exec(text)
  if (!match) return null
  var hour = parseInt(match[1], 10)
  var minute = parseInt(match[2], 10)
  if (hour > 23 || minute > 59) return null
  return hour * 60 + minute
}

function formatMinutes(minutes) {
  var value = Number(minutes)
  if (!isFinite(value)) return ""
  var wrapped = ((Math.round(value) % 1440) + 1440) % 1440
  return pad2(Math.floor(wrapped / 60)) + ":" + pad2(wrapped % 60)
}

// Digits only, clamped to the configurable range; null for anything else,
// so the caller can reject it instead of guessing.
function parseMinutesInput(value) {
  var text = String(value === undefined || value === null ? "" : value).replace(/^\s+|\s+$/g, "")
  if (!/^\d+$/.test(text)) return null
  var parsed = parseInt(text, 10)
  if (!isFinite(parsed)) return null
  return Math.max(0, Math.min(MAX_PRE_MINUTES, parsed))
}

function boolSetting(value, fallback) {
  if (value === undefined || value === null) return fallback
  return value === true || value === 1 || value === "true"
}

// The widget settings entry (shell.json) as a complete config, with every
// invalid or missing value replaced by its default.
function normalizeConfig(settings) {
  var source = settings && typeof settings === "object" ? settings : {}
  var config = {}

  var timeKeys = ["fajr", "sunrise", "dhuhr", "fridayDhuhr", "asr", "maghrib", "isha"]
  for (var i = 0; i < timeKeys.length; i++) {
    var key = timeKeys[i]
    var parsed = parseTimeMinutes(source[key])
    config[key] = parsed === null ? DEFAULT_MINUTES[key] : parsed
  }

  config.showSunrise = boolSetting(source["showSunrise"], false)
  config.fridayEnabled = boolSetting(source["fridayEnabled"], false)
  config.preEnabled = boolSetting(source["preEnabled"], true)
  config.atEnabled = boolSetting(source["atEnabled"], true)
  config.soundOn = boolSetting(source["soundOn"], true)

  var preMinutes = parseMinutesInput(source["preMinutes"])
  config.preMinutes = preMinutes === null ? DEFAULT_PRE_MINUTES : preMinutes

  // Per prayer master switch: turning one off silences both of its alerts
  // while leaving it counting down in the bar and the popup.
  config.alerts = {}
  for (var j = 0; j < PRAYER_IDS.length; j++) {
    var id = PRAYER_IDS[j]
    config.alerts[id] = boolSetting(source[id + "Alerts"], true)
  }

  return config
}

function dateKey(year, month, day) {
  return year + "-" + pad2(Number(month) + 1) + "-" + pad2(day)
}

function keyForDate(date) {
  return dateKey(date.getFullYear(), date.getMonth(), date.getDate())
}

function isFriday(date) {
  return date.getDay() === 5
}

function effectiveMinutes(config, prayerId, date) {
  if (prayerId === "dhuhr" && config.fridayEnabled && isFriday(date))
    return config.fridayDhuhr
  return config[prayerId]
}

function timestampOn(date, minutes) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(),
    Math.floor(minutes / 60), minutes % 60, 0, 0).getTime()
}

// One entry per obligatory prayer for one calendar day. Sunrise is never
// in here: it is display only, so it can never become the next prayer and
// never alarm.
function dayEntries(config, date) {
  var entries = []
  var key = keyForDate(date)
  for (var i = 0; i < PRAYER_IDS.length; i++) {
    var id = PRAYER_IDS[i]
    var minutes = effectiveMinutes(config, id, date)
    entries.push({
      id: id,
      minutes: minutes,
      timestamp: timestampOn(date, minutes),
      dateKey: key,
      fridayOverride: id === "dhuhr" && config.fridayEnabled && isFriday(date),
      isSunrise: false
    })
  }
  return entries
}

function sortedByTimestamp(entries) {
  return entries.slice().sort(function(a, b) { return a.timestamp - b.timestamp })
}

// The next obligatory prayer after `now`. The minute starting at a prayer
// time counts as that prayer being due, so the bar can show the due state
// instead of jumping straight to the following prayer. After the last
// prayer of the day this wraps to the first prayer of tomorrow, computed
// with tomorrow's own Friday rule.
function nextPrayer(config, now) {
  var nowMs = now.getTime()
  var today = sortedByTimestamp(dayEntries(config, now))
  var i
  var entry

  for (i = 0; i < today.length; i++) {
    entry = today[i]
    if (nowMs < entry.timestamp)
      return { entry: entry, msUntil: entry.timestamp - nowMs, due: false, tomorrow: false }
    if (nowMs < entry.timestamp + 60000)
      return { entry: entry, msUntil: 0, due: true, tomorrow: false }
  }

  var tomorrowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  var tomorrow = sortedByTimestamp(dayEntries(config, tomorrowDate))
  entry = tomorrow[0]
  return { entry: entry, msUntil: entry.timestamp - nowMs, due: false, tomorrow: true }
}

// The popup list for one day: the obligatory prayers in their usual order,
// with Sunrise inserted after Fajr when it is shown. Entries are flagged
// past once their due minute has passed, and the next prayer is flagged
// (never Sunrise).
function displayList(config, date, nowMs, next) {
  var entries = dayEntries(config, date)
  if (config.showSunrise) {
    var sunrise = {
      id: "sunrise",
      minutes: config.sunrise,
      timestamp: timestampOn(date, config.sunrise),
      dateKey: keyForDate(date),
      fridayOverride: false,
      isSunrise: true
    }
    entries = [entries[0], sunrise].concat(entries.slice(1))
  }

  for (var i = 0; i < entries.length; i++) {
    var entry = entries[i]
    entry.isPast = entry.timestamp + 60000 <= nowMs
    entry.isNext = !!(next && !entry.isSunrise && !next.tomorrow
      && entry.id === next.entry.id && entry.dateKey === next.entry.dateKey)
  }
  return entries
}

// Warning is the pre alarm window for a prayer whose alerts are on: the
// bar draws urgent from this point, and the pre alarm notification fires
// at its start.
function inWarningWindow(config, next) {
  if (!next || next.due) return false
  if (!config.preEnabled || config.preMinutes <= 0) return false
  if (!config.alerts[next.entry.id]) return false
  return next.msUntil <= config.preMinutes * 60000
}

// Compact countdown for the bar: "0:42" in the final minute, whole minutes
// below an hour, then hours and minutes. Whole units are floored, so the
// label changes on the minute (or second, in the last minute) rather than
// rounding up to a minute that has not arrived yet.
function formatCountdown(msUntil) {
  var ms = Number(msUntil)
  if (!isFinite(ms) || ms <= 0) return "now"
  var totalSeconds = Math.floor(ms / 1000)
  if (totalSeconds < 60)
    return "0:" + pad2(totalSeconds)
  var totalMinutes = Math.floor(totalSeconds / 60)
  if (totalMinutes < 60)
    return totalMinutes + "m"
  return Math.floor(totalMinutes / 60) + "h " + (totalMinutes % 60) + "m"
}

// Epoch based, like the clock widget: local wall time repeats an hour when
// daylight saving ends, but a whole epoch minute always starts on one.
function msUntilNextTick(nowMs, step) {
  return step - nowMs % step
}

// The bar only needs a tick every second while it is printing seconds or
// holding a due prayer; otherwise one tick per minute boundary is enough
// to keep the label and the minute aligned alerts right.
function nextTickDelay(nowMs, msUntil, due) {
  if (due || msUntil < 61000)
    return msUntilNextTick(nowMs, 1000)
  return msUntilNextTick(nowMs, 60000)
}

function alertKey(dateKeyValue, prayerId, kind) {
  return dateKeyValue + "|" + prayerId + "|" + kind
}

function alertEventsForDay(config, date) {
  var events = []
  var key = keyForDate(date)
  var entries = dayEntries(config, date)
  for (var i = 0; i < entries.length; i++) {
    var entry = entries[i]
    if (!config.alerts[entry.id]) continue
    if (config.preEnabled && config.preMinutes > 0)
      events.push({
        key: alertKey(key, entry.id, "pre"),
        prayerId: entry.id,
        kind: "pre",
        atMs: entry.timestamp - config.preMinutes * 60000,
        dateKey: key
      })
    if (config.atEnabled)
      events.push({
        key: alertKey(key, entry.id, "at"),
        prayerId: entry.id,
        kind: "at",
        atMs: entry.timestamp,
        dateKey: key
      })
  }
  return events
}

// Events that should fire at `now`: unmatched by the already fired keys,
// and inside a short grace window after their moment. The grace covers a
// shell reload or a brief sleep that straddles the alert, and is short
// enough that coming back hours later never fires a stale alert. Days
// either side are considered so a pre alarm for a just after midnight
// prayer, or a grace window crossing midnight, still lands on its own
// day's key.
function dueAlerts(config, now, firedKeys) {
  var fired = {}
  var keys = firedKeys || []
  for (var i = 0; i < keys.length && i < 200; i++)
    fired[String(keys[i])] = true

  var nowMs = now.getTime()
  var due = []
  for (var offset = -1; offset <= 1; offset++) {
    var date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
    var events = alertEventsForDay(config, date)
    for (var j = 0; j < events.length; j++) {
      var event = events[j]
      if (fired[event.key]) continue
      if (nowMs >= event.atMs && nowMs < event.atMs + GRACE_MS)
        due.push(event)
    }
  }
  due.sort(function(a, b) { return a.atMs - b.atMs })
  return due
}

var FIRED_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}\|(fajr|dhuhr|asr|maghrib|isha)\|(pre|at)$/

function isValidFiredKey(value) {
  return FIRED_KEY_PATTERN.test(String(value || ""))
}

// Fired keys from disk or memory: valid strings only, de-duplicated, and
// pruned to yesterday onwards so the stored list stays a day or two of
// alerts and a clock set backwards cannot resurrect last week's keys.
function sanitizeFiredKeys(keys, now) {
  var threshold = keyForDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
  var seen = {}
  var out = []
  var input = keys || []
  for (var i = 0; i < input.length && out.length < 100; i++) {
    var key = String(input[i] || "")
    if (!isValidFiredKey(key)) continue
    if (key < threshold) continue
    if (seen[key]) continue
    seen[key] = true
    out.push(key)
  }
  return out
}

function pruneFiredKeys(keys, now) {
  return sanitizeFiredKeys(keys, now)
}

function mergeFiredKeys(existing, incoming, now) {
  return sanitizeFiredKeys((existing || []).concat(incoming || []), now)
}

if (typeof module !== "undefined") {
  module.exports = {
    MS_PER_DAY: MS_PER_DAY,
    GRACE_MS: GRACE_MS,
    PRAYER_IDS: PRAYER_IDS,
    DEFAULT_MINUTES: DEFAULT_MINUTES,
    DEFAULT_PRE_MINUTES: DEFAULT_PRE_MINUTES,
    MAX_PRE_MINUTES: MAX_PRE_MINUTES,
    defaultMinutes: defaultMinutes,
    pad2: pad2,
    parseTimeMinutes: parseTimeMinutes,
    formatMinutes: formatMinutes,
    parseMinutesInput: parseMinutesInput,
    normalizeConfig: normalizeConfig,
    dateKey: dateKey,
    keyForDate: keyForDate,
    isFriday: isFriday,
    effectiveMinutes: effectiveMinutes,
    dayEntries: dayEntries,
    nextPrayer: nextPrayer,
    displayList: displayList,
    inWarningWindow: inWarningWindow,
    formatCountdown: formatCountdown,
    msUntilNextTick: msUntilNextTick,
    nextTickDelay: nextTickDelay,
    alertKey: alertKey,
    alertEventsForDay: alertEventsForDay,
    dueAlerts: dueAlerts,
    isValidFiredKey: isValidFiredKey,
    sanitizeFiredKeys: sanitizeFiredKeys,
    pruneFiredKeys: pruneFiredKeys,
    mergeFiredKeys: mergeFiredKeys
  }
}

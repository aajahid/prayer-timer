#!/usr/bin/env node
// Logic tests for Model.js: next prayer, midnight wrap, the Friday
// override, countdown formatting, and fire-once alerts.
// Run: node tests/model-test.js

"use strict"

const assert = require("assert")
const Model = require("../Model.js")

let failures = 0
function test(name, fn) {
  try {
    fn()
    console.log("ok - " + name)
  } catch (error) {
    failures++
    console.log("NOT OK - " + name)
    console.log("  " + String(error && error.message ? error.message : error))
  }
}

// Local times, so the tests mean the same in every timezone.
function at(year, month, day, hour, minute, second) {
  return new Date(year, month, day, hour, minute, second || 0, 0)
}

// The first Friday on or after the given date, found by asking Date, so
// the Friday tests cannot drift from the calendar.
function fridayOnOrAfter(date) {
  const cursor = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  while (cursor.getDay() !== 5) cursor.setDate(cursor.getDate() + 1)
  return cursor
}

const baseSettings = {
  fajr: "05:30",
  sunrise: "07:00",
  dhuhr: "13:00",
  fridayDhuhr: "12:30",
  asr: "16:00",
  maghrib: "18:15",
  isha: "20:00",
  showSunrise: true,
  fridayEnabled: true,
  preEnabled: true,
  atEnabled: true,
  preMinutes: 10,
  soundOn: true
}
const config = Model.normalizeConfig(baseSettings)

test("parseTimeMinutes accepts HH:MM and rejects nonsense", () => {
  assert.strictEqual(Model.parseTimeMinutes("05:30"), 330)
  assert.strictEqual(Model.parseTimeMinutes("5:30"), 330)
  assert.strictEqual(Model.parseTimeMinutes(" 23:59 "), 1439)
  assert.strictEqual(Model.parseTimeMinutes("00:00"), 0)
  assert.strictEqual(Model.parseTimeMinutes("24:00"), null)
  assert.strictEqual(Model.parseTimeMinutes("12:60"), null)
  assert.strictEqual(Model.parseTimeMinutes("12:5"), null)
  assert.strictEqual(Model.parseTimeMinutes("noon"), null)
  assert.strictEqual(Model.parseTimeMinutes(""), null)
  assert.strictEqual(Model.parseTimeMinutes(null), null)
  assert.strictEqual(Model.parseTimeMinutes(undefined), null)
})

test("formatMinutes round trips and wraps", () => {
  assert.strictEqual(Model.formatMinutes(330), "05:30")
  assert.strictEqual(Model.formatMinutes(0), "00:00")
  assert.strictEqual(Model.formatMinutes(1439), "23:59")
  assert.strictEqual(Model.formatMinutes(1440), "00:00")
  assert.strictEqual(Model.formatMinutes("junk"), "")
})

test("normalizeConfig falls back for invalid times and clamps pre minutes", () => {
  const fallback = Model.normalizeConfig({ fajr: "25:99", preMinutes: "junk" })
  assert.strictEqual(fallback.fajr, Model.DEFAULT_MINUTES.fajr)
  assert.strictEqual(fallback.preMinutes, 10)
  assert.strictEqual(Model.normalizeConfig({ preMinutes: 999 }).preMinutes, 60)
  assert.strictEqual(Model.normalizeConfig({ preMinutes: -5 }).preMinutes, 10)
  assert.strictEqual(Model.normalizeConfig({}).showSunrise, false)
  assert.strictEqual(Model.normalizeConfig({}).fridayEnabled, false)
  assert.strictEqual(Model.normalizeConfig({}).soundOn, true)
  assert.strictEqual(Model.normalizeConfig({}).alerts.maghrib, true)
  assert.strictEqual(Model.normalizeConfig({ maghribAlerts: false }).alerts.maghrib, false)
  assert.strictEqual(Model.parseMinutesInput("75"), 60)
  assert.strictEqual(Model.parseMinutesInput(""), null)
  assert.strictEqual(Model.parseMinutesInput("10m"), null)
})

test("next prayer before Fajr is today's Fajr", () => {
  const next = Model.nextPrayer(config, at(2026, 11, 12, 4, 0))
  assert.strictEqual(next.entry.id, "fajr")
  assert.strictEqual(next.due, false)
  assert.strictEqual(next.tomorrow, false)
  assert.strictEqual(next.msUntil, 90 * 60000)
})

test("next prayer between prayers skips Sunrise even when it is shown", () => {
  // 06:00 is after Fajr and before Sunrise, but Sunrise never counts.
  const next = Model.nextPrayer(config, at(2026, 11, 12, 6, 0))
  assert.strictEqual(next.entry.id, "dhuhr")
  const list = Model.displayList(config, at(2026, 11, 12, 6, 0), at(2026, 11, 12, 6, 0).getTime(), next)
  assert.deepStrictEqual(list.map(e => e.id),
    ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"])
  assert.strictEqual(list[1].isSunrise, true)
  assert.strictEqual(list[1].isNext, false)
  assert.strictEqual(list[0].isPast, true)
})

test("the prayer minute is due, and the minute after is past", () => {
  const due = Model.nextPrayer(config, at(2026, 11, 12, 18, 15, 30))
  assert.strictEqual(due.entry.id, "maghrib")
  assert.strictEqual(due.due, true)
  assert.strictEqual(due.msUntil, 0)

  const after = Model.nextPrayer(config, at(2026, 11, 12, 18, 16, 0))
  assert.strictEqual(after.entry.id, "isha")
  assert.strictEqual(after.due, false)
})

test("after Isha the next prayer wraps to tomorrow's Fajr across midnight", () => {
  const late = Model.nextPrayer(config, at(2026, 11, 12, 23, 59))
  assert.strictEqual(late.entry.id, "fajr")
  assert.strictEqual(late.tomorrow, true)
  assert.strictEqual(late.entry.dateKey, "2026-12-13")
  // 23:59 to 05:30 tomorrow is 5h 31m.
  assert.strictEqual(late.msUntil, (5 * 60 + 31) * 60000)

  const early = Model.nextPrayer(config, at(2026, 11, 13, 0, 1))
  assert.strictEqual(early.entry.id, "fajr")
  assert.strictEqual(early.tomorrow, false)
  assert.strictEqual(early.entry.dateKey, "2026-12-13")
})

test("countdown formatting for seconds, minutes, and hours", () => {
  assert.strictEqual(Model.formatCountdown(0), "now")
  assert.strictEqual(Model.formatCountdown(-5), "now")
  assert.strictEqual(Model.formatCountdown(42000), "0:42")
  assert.strictEqual(Model.formatCountdown(59900), "0:59")
  assert.strictEqual(Model.formatCountdown(60000), "1m")
  assert.strictEqual(Model.formatCountdown(42 * 60000), "42m")
  assert.strictEqual(Model.formatCountdown((42 * 60 + 30) * 1000), "42m")
  assert.strictEqual(Model.formatCountdown((60 + 12) * 60000), "1h 12m")
  assert.strictEqual(Model.formatCountdown((2 * 60 + 5) * 60000), "2h 5m")
  assert.strictEqual(Model.formatCountdown((5 * 60 + 31) * 60000), "5h 31m")
})

test("tick delay is a second in the final minute and a minute otherwise", () => {
  const now = at(2026, 11, 12, 12, 0, 30).getTime()
  assert.strictEqual(Model.nextTickDelay(now, 10 * 60000, false), 30000)
  assert.strictEqual(Model.nextTickDelay(now, 30000, false), 1000)
  assert.strictEqual(Model.nextTickDelay(now, 0, true), 1000)
})

test("Friday override swaps only Friday's Dhuhr", () => {
  const friday = fridayOnOrAfter(at(2026, 11, 12, 0, 0))
  const thursday = new Date(friday.getFullYear(), friday.getMonth(), friday.getDate() - 1)
  assert.strictEqual(friday.getDay(), 5)
  assert.strictEqual(thursday.getDay(), 4)

  const fridayDhuhr = Model.dayEntries(config, friday).find(e => e.id === "dhuhr")
  assert.strictEqual(fridayDhuhr.minutes, 12 * 60 + 30)
  assert.strictEqual(fridayDhuhr.fridayOverride, true)

  const thursdayDhuhr = Model.dayEntries(config, thursday).find(e => e.id === "dhuhr")
  assert.strictEqual(thursdayDhuhr.minutes, 13 * 60)
  assert.strictEqual(thursdayDhuhr.fridayOverride, false)

  // Other prayers keep their times on Friday.
  const fridayFajr = Model.dayEntries(config, friday).find(e => e.id === "fajr")
  assert.strictEqual(fridayFajr.minutes, 5 * 60 + 30)

  const withoutOverride = Model.normalizeConfig(Object.assign({}, baseSettings, { fridayEnabled: false }))
  const plainFridayDhuhr = Model.dayEntries(withoutOverride, friday).find(e => e.id === "dhuhr")
  assert.strictEqual(plainFridayDhuhr.minutes, 13 * 60)

  // And the wrap out of Thursday night lands on Friday Fajr, while the
  // countdown on Friday morning aims at the Jumu'ah time.
  const wrap = Model.nextPrayer(config, at(thursday.getFullYear(), thursday.getMonth(), thursday.getDate(), 21, 0))
  assert.strictEqual(wrap.entry.id, "fajr")
  assert.strictEqual(wrap.tomorrow, true)
  const fridayMorning = Model.nextPrayer(config, at(friday.getFullYear(), friday.getMonth(), friday.getDate(), 11, 0))
  assert.strictEqual(fridayMorning.entry.id, "dhuhr")
  assert.strictEqual(fridayMorning.entry.minutes, 12 * 60 + 30)
})

test("warning window is the pre alarm window for an alerting prayer", () => {
  const inside = Model.nextPrayer(config, at(2026, 11, 12, 18, 6))
  assert.strictEqual(inside.entry.id, "maghrib")
  assert.strictEqual(Model.inWarningWindow(config, inside), true)

  const outside = Model.nextPrayer(config, at(2026, 11, 12, 17, 0))
  assert.strictEqual(Model.inWarningWindow(config, outside), false)

  const silenced = Model.normalizeConfig(Object.assign({}, baseSettings, { maghribAlerts: false }))
  assert.strictEqual(Model.inWarningWindow(silenced, inside), false)
})

test("pre and at alerts fire at their moments, once each", () => {
  const day = at(2026, 11, 12, 0, 0)
  const preAt = at(2026, 11, 12, 18, 5)
  const atTime = at(2026, 11, 12, 18, 15)

  assert.deepStrictEqual(Model.dueAlerts(config, at(2026, 11, 12, 18, 4, 59), []).map(e => e.kind), [])
  assert.deepStrictEqual(Model.dueAlerts(config, preAt, []).map(e => e.kind), ["pre"])
  assert.deepStrictEqual(Model.dueAlerts(config, atTime, []).map(e => e.kind), ["at"])

  // Already fired keys, as persisted, suppress a refire however the
  // shell came back or the clock moved.
  const preKey = Model.alertKey(Model.keyForDate(day), "maghrib", "pre")
  const atKey = Model.alertKey(Model.keyForDate(day), "maghrib", "at")
  assert.deepStrictEqual(Model.dueAlerts(config, atTime, [preKey]).map(e => e.kind), ["at"])
  assert.deepStrictEqual(Model.dueAlerts(config, preAt, [preKey]), [])
  assert.deepStrictEqual(Model.dueAlerts(config, atTime, [atKey]), [])
  assert.strictEqual(preKey, "2026-12-12|maghrib|pre")
})

test("alerts fire inside the grace window only, never stale", () => {
  // 90 seconds late still fires; five minutes late does not.
  assert.deepStrictEqual(
    Model.dueAlerts(config, at(2026, 11, 12, 18, 6, 30), []).map(e => e.kind), ["pre"])
  assert.deepStrictEqual(
    Model.dueAlerts(config, at(2026, 11, 12, 18, 10, 0), []).map(e => e.kind), [])
  assert.deepStrictEqual(
    Model.dueAlerts(config, at(2026, 11, 12, 20, 5, 0), []).map(e => e.kind), [])
  // Coming back during the at-time grace fires the at alert alone.
  assert.deepStrictEqual(
    Model.dueAlerts(config, at(2026, 11, 12, 18, 16, 0), []).map(e => e.kind), ["at"])
})

test("toggles silence alerts: per prayer, pre, at, and zero pre minutes", () => {
  const atTime = at(2026, 11, 12, 18, 15)
  const preAt = at(2026, 11, 12, 18, 5)

  const silenced = Model.normalizeConfig(Object.assign({}, baseSettings, { maghribAlerts: false }))
  assert.deepStrictEqual(Model.dueAlerts(silenced, atTime, []), [])
  assert.deepStrictEqual(Model.dueAlerts(silenced, preAt, []), [])

  const noPre = Model.normalizeConfig(Object.assign({}, baseSettings, { preEnabled: false }))
  assert.deepStrictEqual(Model.dueAlerts(noPre, preAt, []), [])
  assert.strictEqual(Model.dueAlerts(noPre, atTime, []).length, 1)

  const noAt = Model.normalizeConfig(Object.assign({}, baseSettings, { atEnabled: false }))
  assert.deepStrictEqual(Model.dueAlerts(noAt, atTime, []), [])
  assert.strictEqual(Model.dueAlerts(noAt, preAt, []).length, 1)

  const zeroPre = Model.normalizeConfig(Object.assign({}, baseSettings, { preMinutes: 0 }))
  assert.deepStrictEqual(Model.dueAlerts(zeroPre, atTime, []).map(e => e.kind), ["at"])
})

test("Sunrise never alarms and a just after midnight Fajr pre alarm belongs to tonight", () => {
  const events = Model.alertEventsForDay(config, at(2026, 11, 12, 0, 0))
  assert.strictEqual(events.some(e => e.prayerId === "sunrise"), false)
  assert.strictEqual(events.length, 10)

  const oddTimes = Model.normalizeConfig(Object.assign({}, baseSettings, { fajr: "00:05" }))
  const tonight = Model.dueAlerts(oddTimes, at(2026, 11, 12, 23, 55), [])
  assert.deepStrictEqual(tonight.map(e => e.kind + ":" + e.prayerId), ["pre:fajr"])
  assert.strictEqual(tonight[0].dateKey, "2026-12-13")
})

test("Friday pre alarm uses the Jumu'ah time", () => {
  const friday = fridayOnOrAfter(at(2026, 11, 12, 0, 0))
  const preAt = at(friday.getFullYear(), friday.getMonth(), friday.getDate(), 12, 20)
  const due = Model.dueAlerts(config, preAt, [])
  assert.deepStrictEqual(due.map(e => e.prayerId), ["dhuhr"])
  assert.strictEqual(due[0].kind, "pre")
})

test("fired keys sanitize and prune to yesterday onwards", () => {
  const now = at(2026, 11, 12, 12, 0)
  const cleaned = Model.sanitizeFiredKeys([
    "2026-12-12|fajr|pre",
    "2026-12-12|fajr|pre",
    "2026-12-11|isha|at",
    "2026-12-10|isha|at",
    "junk",
    "2026-12-12|sunrise|at",
    "",
    null,
    "2026-12-12|fajr|bogus"
  ], now)
  assert.deepStrictEqual(cleaned, ["2026-12-12|fajr|pre", "2026-12-11|isha|at"])
  assert.deepStrictEqual(Model.mergeFiredKeys(["2026-12-12|fajr|pre"], ["2026-12-12|dhuhr|at"], now),
    ["2026-12-12|fajr|pre", "2026-12-12|dhuhr|at"])
})

if (failures > 0) {
  console.log(failures + " test(s) failed")
  process.exit(1)
}
console.log("all tests passed")

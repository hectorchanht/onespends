// The numbers behind 統計 (js/stats.js, the pure half). Run: node tests/stats.test.mjs
import assert from "node:assert/strict";
import { aggregateStats, chooseCurrency, currencySummary, daysInRange, getPresetRange, normalizeCustomRange, previousRange, recordsInRange } from "../js/stats.js";
import { known, summary, test } from "./helpers.mjs";

const rec = (date, amount, extra = {}) => ({ date, amount, currency: "HKD", category: "餐飲", vendor: "A", ...extra });
const span = ({ start, end }) => [start, end];
const on = (y, m, d) => new Date(y, m - 1, d, 12);

await test("preset ranges end today and start where the chip says", () => {
  const today = on(2026, 10, 15);
  assert.deepEqual(span(getPresetRange("month", today)), ["2026-10-01", "2026-10-15"]);
  assert.deepEqual(span(getPresetRange("prevMonth", today)), ["2026-09-01", "2026-09-30"]);
  assert.deepEqual(span(getPresetRange("7d", today)), ["2026-10-09", "2026-10-15"]);
  assert.deepEqual(span(getPresetRange("30d", today)), ["2026-09-16", "2026-10-15"]);
  assert.deepEqual(span(getPresetRange("3m", today)), ["2026-08-01", "2026-10-15"]);
  assert.deepEqual(span(getPresetRange("year", today)), ["2026-01-01", "2026-10-15"]);
});
await test("last month, 7 and 30 days cross the new year; February knows leap years", () => {
  assert.deepEqual(span(getPresetRange("prevMonth", on(2027, 1, 5))), ["2026-12-01", "2026-12-31"]);
  assert.deepEqual(span(getPresetRange("7d", on(2027, 1, 3))), ["2026-12-28", "2027-01-03"]);
  assert.deepEqual(span(getPresetRange("30d", on(2027, 1, 3))), ["2026-12-05", "2027-01-03"]);
  assert.deepEqual(span(getPresetRange("prevMonth", on(2028, 3, 31))), ["2028-02-01", "2028-02-29"]);
});
await test("the 3-month range is right in March, its first month without a new year in it", () =>
  assert.equal(getPresetRange("3m", on(2027, 3, 1)).start, "2027-01-01"));
await known("in January the 3-month range starts on a date that does not exist", () =>
  assert.equal(getPresetRange("3m", on(2027, 1, 15)).start, "2026-11-01"));
await known("in February too", () => assert.equal(getPresetRange("3m", on(2027, 2, 15)).start, "2026-12-01"));
await known("so in January the 3-month total leaves out November and December", () => {
  const range = getPresetRange("3m", on(2027, 1, 15));
  assert.equal(aggregateStats([rec("2026-11-20", 100), rec("2026-12-20", 10), rec("2027-01-10", 1)], "HKD", range).total, 111);
});

await test("custom range: one empty side is one day, a reversed one is clamped", () => {
  assert.equal(normalizeCustomRange("", ""), null);
  assert.deepEqual(span(normalizeCustomRange("2026-10-05", "")), ["2026-10-05", "2026-10-05"]);
  const r = normalizeCustomRange("2026-10-05", "2026-10-01");
  assert.deepEqual([...span(r), r.clamped], ["2026-10-05", "2026-10-05", true]);
});
await test("the previous range has the same length and touches this one", () => {
  const range = { start: "2026-03-01", end: "2026-03-10" };
  assert.deepEqual(span(previousRange(range)), ["2026-02-19", "2026-02-28"]);
  assert.equal(daysInRange(previousRange(range)), daysInRange(range));
});
await test("both ends of a range count", () =>
  assert.deepEqual(recordsInRange(["2026-09-30", "2026-10-01", "2026-10-31", "2026-11-01"].map((d) => rec(d, 1)), { start: "2026-10-01", end: "2026-10-31" }).map((r) => r.date), ["2026-10-01", "2026-10-31"]));

await test("currencies are never added together; the most used one leads unless another was picked", () => {
  const list = [rec("2026-10-01", 5), rec("2026-10-02", 6), rec("2026-10-02", 9000, { currency: "JPY" })];
  assert.deepEqual(currencySummary(list), [{ currency: "HKD", count: 2, total: 11 }, { currency: "JPY", count: 1, total: 9000 }]);
  assert.equal(chooseCurrency(list, ""), "HKD");
  assert.equal(chooseCurrency(list, "JPY"), "JPY");
  assert.equal(chooseCurrency(list, "USD"), "HKD");
  assert.equal(chooseCurrency([], "HKD"), "");
});

const range = { start: "2026-10-05", end: "2026-10-11" }; // Monday to Sunday
const stats = aggregateStats([
  rec("2026-10-05", 30), rec("2026-10-05", 10, { vendor: "B", category: "交通" }), rec("2026-10-11", 60, { vendor: "B" }),
  rec("2026-10-06", 999, { currency: "JPY" }), rec("2026-10-04", 50), rec("2026-10-12", 7777),
], "HKD", range);
await test("total, average, biggest and change against the previous range", () => {
  assert.equal(stats.total, 100);
  assert.equal(stats.count, 3);
  assert.equal(stats.dailyAverage, 100 / 7);
  assert.equal(stats.maxAmount, 60);
  assert.equal(stats.previousTotal, 50);
  assert.equal(stats.deltaPct, 100);
});
await test("categories and vendors are summed and sorted by amount", () => {
  assert.deepEqual(stats.categories.map((c) => [c.category, c.amount, c.share]), [["餐飲", 90, 0.9], ["交通", 10, 0.1]]);
  assert.deepEqual(stats.vendors.map((v) => [v.vendor, v.amount, v.count]), [["B", 70, 2], ["A", 30, 1]]);
});
await test("the week starts on Monday", () => assert.deepEqual(stats.weekday.values, [40, 0, 0, 0, 0, 0, 60]));
await test("the daily trend has one bar for each day and adds up to the total", () => {
  assert.equal(stats.trend.kind, "daily");
  assert.deepEqual(stats.trend.values, [40, 0, 0, 0, 0, 0, 60]);
});
await test("over 31 days the trend is monthly, with the empty months, across a new year", () => {
  const { trend } = aggregateStats([rec("2026-11-30", 1), rec("2027-01-02", 2)], "HKD", { start: "2026-11-15", end: "2027-01-31" });
  assert.deepEqual([trend.kind, trend.titles, trend.values], ["monthly", ["2026-11", "2026-12", "2027-01"], [1, 0, 2]]);
});
await test("no records: zeros and no percentage, never NaN", () => {
  const s = aggregateStats([], "HKD", range);
  assert.deepEqual([s.total, s.dailyAverage, s.maxRecord, s.deltaPct, s.categories], [0, 0, null, null, []]);
});
summary();

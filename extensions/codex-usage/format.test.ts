import assert from "node:assert/strict";
import test from "node:test";

import { formatDetails, formatFooter } from "./format.ts";
import type { UsageLimit, UsageSnapshot } from "./usage.ts";

const now = Date.UTC(2026, 11, 15, 16);
const minute = 60_000;
const allowance: UsageLimit = {
  kind: "spend",
  unit: "credit",
  used: 1242.75,
  limit: 2500,
  usedPercent: 49.71,
  resetsAt: now + 16 * 86400_000,
};

function windowLimit(windowSeconds: number, usedPercent: number): UsageLimit {
  return { kind: "window", windowSeconds, usedPercent, resetsAt: now + 134 * minute };
}

function snapshot(...limits: UsageLimit[]): UsageSnapshot {
  return { limits, fetchedAt: now };
}

test("compact footer rounds credits but preserves cents for USD", () => {
  assert.equal(formatFooter(snapshot(allowance)), "49.7% · 1,243/2,500 cr");

  const budget = { ...allowance, unit: "usd" as const };
  assert.equal(formatFooter(snapshot(budget)), "49.7% · $1,242.75/$2,500.00");
});

test("shows each window's actual duration, with spend last for combined accounts", () => {
  const primary = windowLimit(18_000, 37);
  const secondary = windowLimit(604_800, 62);

  assert.equal(formatFooter(snapshot(primary, secondary)), "5h 37% · 7d 62%");
  const combined = snapshot(allowance, primary, secondary);
  assert.equal(formatFooter(combined), "5h 37% · 7d 62% · credits 49.7%");

  assert.equal(formatFooter(snapshot(windowLimit(5430, 0))), "1h30m30s 0%");
  assert.equal(formatFooter(snapshot()), "N/A");
});

test("dims the whole credit footer, including amounts and separators", () => {
  const footer = formatFooter(snapshot(allowance), {
    color: (color, text) => `[${color}:${text}]`,
  });

  assert.equal(footer, "[dim:49.7%][dim: · ][dim:1,243/2,500 cr]");
});

test("only elevated percentages stand out from the dim footer", () => {
  const usage = snapshot(windowLimit(900, 74), windowLimit(3600, 75), windowLimit(7200, 90));
  const footer = formatFooter(usage, {
    color: (color, text) => `[${color}:${text}]`,
    stale: true,
  });

  const expected = [
    "[dim:15m] [dim:74%]",
    "[dim:1h] [warning:75%]",
    "[dim:2h] [error:90%][dim: (stale)]",
  ];
  assert.equal(footer, expected.join("[dim: · ]"));
});

test("warning and error colors match the rounded percentages", () => {
  const usage = snapshot(windowLimit(900, 74.96), windowLimit(3600, 89.96));
  const footer = formatFooter(usage, {
    color: (color, text) => color === "dim" ? text : `[${color}:${text}]`,
  });

  assert.equal(footer, "15m [warning:75%] · 1h [error:90%]");
});

test("rounding does not turn a nearly exhausted limit into an exhausted one", () => {
  assert.equal(formatFooter(snapshot(windowLimit(900, 99.99))), "15m >99.9%");
  assert.equal(formatFooter(snapshot(windowLimit(900, 100))), "15m 100%");
});

test("overruns show the reported usage but never negative remaining capacity", () => {
  const details = formatDetails(snapshot(windowLimit(900, 100.4)), now);
  assert.match(details, /Used +100\.4%/);
  assert.match(details, /Remaining +0%/);
});

test("details retain fractional amounts, local reset dates and relative time", () => {
  const details = formatDetails(snapshot(allowance, windowLimit(18_000, 37)), now);
  assert.match(details, /1,242\.75 \/ 2,500 credits \(49\.7%\)/);
  assert.match(details, /1,257\.25 credits/);
  assert.match(details, /Resets +.+ \(16d\)/);
  assert.match(details, /Remaining +63%/);
  assert.match(details, /\(2h14m\)/);
  assert.match(details, /Updated just now$/);
});

test("countdowns distinguish a reset within a minute from a passed reset", () => {
  const limit = windowLimit(900, 100);
  const usage = snapshot(limit);
  assert.match(formatDetails(usage, limit.resetsAt - minute), /\(1m\)/);
  assert.match(formatDetails(usage, limit.resetsAt - 1), /\(<1m\)/);

  const expired = formatDetails(usage, limit.resetsAt);
  assert.match(expired, /reset passed/);
  assert.match(expired, /Remaining +0%/);
  assert.match(expired, /Updated 2h14m ago/);
});

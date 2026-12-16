import assert from "node:assert/strict";
import test from "node:test";

import { parseUsage } from "./usage.ts";

const fetchedAt = 1_798_000_000_000;
const reset = 1_798_761_600;

const creditAllowance = {
  source: "group_based_spend_controls",
  unit: "credit",
  limit: "2500",
  used: "1242.75",
  remaining: "1257.25",
  used_percent: 50,
  reset_at: reset,
};

const primary = { used_percent: 37, limit_window_seconds: 18_000, reset_at: reset };
const secondary = { used_percent: 62, limit_window_seconds: 604_800, reset_at: reset + 3600 };

test("work account uses precise credit amounts even when the reported percentage is rounded", () => {
  const payload = {
    plan_type: "business",
    rate_limit: null,
    credits: { has_credits: true, unlimited: false, balance: null },
    spend_control: { reached: false, individual_limit: creditAllowance },
  };

  const snapshot = parseUsage(payload, fetchedAt);

  assert.equal(snapshot?.fetchedAt, fetchedAt);
  assert.deepEqual(snapshot.limits, [
    {
      kind: "spend",
      unit: "credit",
      limit: 2500,
      used: 1242.75,
      usedPercent: 49.71,
      resetsAt: reset * 1000,
    },
  ]);
});

test("allowances without a unit default to credits", () => {
  const allowance = { limit: "100", used: "25", reset_at: reset };
  for (const individual of [allowance, { ...allowance, unit: null }]) {
    const snapshot = parseUsage({ spend_control: { individual_limit: individual } });
    assert.deepEqual(snapshot?.limits, [
      { kind: "spend", unit: "credit", used: 25, limit: 100, usedPercent: 25, resetsAt: reset * 1000 },
    ]);
  }
});

test("personal account preserves each window's duration and reset time", () => {
  const snapshot = parseUsage({
    plan_type: "plus",
    rate_limit: { primary_window: primary, secondary_window: secondary },
  });

  assert.deepEqual(snapshot?.limits, [
    { kind: "window", windowSeconds: 18_000, usedPercent: 37, resetsAt: reset * 1000 },
    { kind: "window", windowSeconds: 604_800, usedPercent: 62, resetsAt: (reset + 3600) * 1000 },
  ]);
});

test("a window over its allowance stays visible", () => {
  const overrun = { ...primary, used_percent: 100.4 };
  const snapshot = parseUsage({ rate_limit: { primary_window: overrun } });
  assert.equal(snapshot?.limits[0].usedPercent, 100.4);
});

test("spend controls and windows coexist without a plan label, including exhausted and unused limits", () => {
  const exhaustedBudget = { unit: "usd", limit: 42, used: 42, reset_at: reset };
  const unusedWindow = { used_percent: 0, limit_window_seconds: 900, reset_at: reset };

  const snapshot = parseUsage({
    spend_control: { individual_limit: exhaustedBudget },
    rate_limit: { secondary_window: unusedWindow },
  });

  assert.deepEqual(snapshot?.limits, [
    { kind: "spend", unit: "usd", limit: 42, used: 42, usedPercent: 100, resetsAt: reset * 1000 },
    { kind: "window", windowSeconds: 900, usedPercent: 0, resetsAt: reset * 1000 },
  ]);
});

test("malformed limits cannot hide a valid sibling", () => {
  const invalidAmounts = ["", " ", "0x10", "12oops", -1, null, false, NaN, Infinity, undefined];

  for (const invalid of invalidAmounts) {
    const invalidAllowance = { ...creditAllowance, used: invalid };
    const invalidWindow = { ...primary, used_percent: invalid };

    const snapshot = parseUsage({
      spend_control: { individual_limit: invalidAllowance },
      rate_limit: { primary_window: invalidWindow, secondary_window: secondary },
    });

    assert.deepEqual(snapshot?.limits, [
      { kind: "window", windowSeconds: 604_800, usedPercent: 62, resetsAt: (reset + 3600) * 1000 },
    ]);
  }
});

test("rejects a response when none of the reported limits can be read", () => {
  const invalidAllowances = [
    { ...creditAllowance, unit: "tokens" },
    { ...creditAllowance, limit: "0" },
    { ...creditAllowance, reset_at: undefined },
    { ...creditAllowance, reset_at: 1e30 },
  ];

  for (const allowance of invalidAllowances) {
    const snapshot = parseUsage({ spend_control: { individual_limit: allowance } });
    assert.equal(snapshot, undefined);
  }

  const invalidWindows = [
    { ...primary, limit_window_seconds: 0 },
    { ...primary, used_percent: "37" },
    { ...primary, reset_at: reset + 0.5 },
    { ...primary, reset_at: null },
  ];

  for (const window of invalidWindows) {
    const snapshot = parseUsage({ rate_limit: { primary_window: window } });
    assert.equal(snapshot, undefined);
  }
});

test("distinguishes accounts without limits from unexpected payloads", () => {
  const noLimits = [
    { rate_limit: null, spend_control: null },
    { rate_limit: { primary_window: null }, spend_control: { reached: false } },
    { spend_control: { individual_limit: null } },
  ];

  for (const payload of noLimits) {
    assert.deepEqual(parseUsage(payload, fetchedAt), { fetchedAt, limits: [] });
  }

  for (const invalid of [null, [], "oops", { error: "unauthorized" }, { rate_limit: [] }, { spend_control: 0 }]) {
    assert.equal(parseUsage(invalid), undefined);
  }
});

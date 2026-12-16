import assert from "node:assert/strict";
import test from "node:test";

import type { AccountResult, UsageAccount, UsageResult } from "./client.ts";
import { UsageRefresh } from "./refresh.ts";

const minute = 60_000;
const start = Date.UTC(2026, 11, 15, 16);
const superseded = { ok: false, reason: "superseded" };

function reading(fetchedAt: number, usedPercent = 20): UsageResult {
  const resetsAt = fetchedAt + 5 * minute;
  const snapshot = {
    fetchedAt,
    limits: [{ kind: "window" as const, windowSeconds: 900, usedPercent, resetsAt }],
  };
  return { ok: true, snapshot };
}

function signedIn(account: UsageAccount) {
  return async (): Promise<AccountResult> => ({ ok: true, account });
}

function fixture() {
  let now = start;
  let requests = 0;
  let response = reading(now);
  const usage = new UsageRefresh(() => now);

  const account: UsageAccount = {
    key: "work",
    async fetchUsage() {
      requests++;
      return response;
    },
  };

  return {
    usage,
    account,
    requests: () => requests,
    advance(milliseconds: number) {
      now += milliseconds;
    },
    respondWith(result: UsageResult) {
      response = result;
    },
  };
}

test("automatic requests wait a minute, manual ones bypass freshness", async () => {
  const clock = fixture();
  const { usage, account } = clock;
  await usage.refresh(signedIn(account));

  clock.advance(minute - 1);
  await usage.refresh(signedIn(account));
  assert.equal(clock.requests(), 1);

  clock.advance(1);
  await usage.refresh(signedIn(account));
  assert.equal(clock.requests(), 2);

  await usage.refresh(signedIn(account), true);
  assert.equal(clock.requests(), 3);
});

test("concurrent checks for one account share the pending request, even when forced", async () => {
  const clock = fixture();
  const { usage, account } = clock;
  const first = usage.refresh(signedIn(account));
  const second = usage.refresh(signedIn(account), true);

  const results = await Promise.all([first, second]);
  assert.ok(results[0].ok);
  assert.deepEqual(results[1], results[0]);
  assert.equal(clock.requests(), 1);
});

test("a passed reset marks the snapshot stale without polling or assuming zero usage", async () => {
  const clock = fixture();
  await clock.usage.refresh(signedIn(clock.account));
  assert.equal(clock.usage.stale, false);

  clock.advance(5 * minute);
  assert.equal(clock.usage.stale, true);
  assert.equal(clock.usage.snapshot?.limits[0].usedPercent, 20);
  assert.equal(clock.requests(), 1);
});

test("transient failures preserve the last reading, double the delay and recover on success", async () => {
  const clock = fixture();
  const { usage, account } = clock;
  await usage.refresh(signedIn(account));
  const original = usage.snapshot;

  clock.respondWith({ ok: false, reason: "network" });
  clock.advance(minute);
  await usage.refresh(signedIn(account));
  assert.equal(usage.snapshot, original);
  assert.equal(usage.stale, true);

  clock.advance(minute);
  await usage.refresh(signedIn(account));
  clock.advance(minute);
  await usage.refresh(signedIn(account));
  assert.equal(clock.requests(), 3);

  clock.advance(minute);
  clock.respondWith(reading(start + 4 * minute, 40));
  await usage.refresh(signedIn(account));
  assert.equal(usage.stale, false);
  assert.equal(usage.snapshot?.limits[0].usedPercent, 40);

  clock.advance(minute);
  await usage.refresh(signedIn(account));
  assert.equal(clock.requests(), 5);
});

test("automatic retries stop doubling at 15 minutes", async () => {
  const clock = fixture();
  const { usage, account } = clock;
  clock.respondWith({ ok: false, reason: "network" });
  await usage.refresh(signedIn(account));

  for (const minutes of [1, 2, 4, 8, 15, 15]) {
    const before = clock.requests();
    clock.advance(minutes * minute - 1);
    await usage.refresh(signedIn(account));
    assert.equal(clock.requests(), before);

    clock.advance(1);
    await usage.refresh(signedIn(account));
    assert.equal(clock.requests(), before + 1);
  }
});

test("Retry-After also applies to forced requests", async () => {
  const retryAt = start + 3 * minute;
  for (const status of [429, 503]) {
    const clock = fixture();
    const { usage, account } = clock;

    clock.respondWith({ ok: false, reason: "http", status, retryAt });
    await usage.refresh(signedIn(account));
    clock.advance(3 * minute - 1);
    await usage.refresh(signedIn(account));
    await usage.refresh(signedIn(account), true);
    assert.equal(clock.requests(), 1);

    clock.advance(1);
    await usage.refresh(signedIn(account));
    assert.equal(clock.requests(), 2);
  }
});

test("a server deadline follows only its account across provider and account changes", async () => {
  const clock = fixture();
  const { usage, account } = clock;
  const blocked: UsageResult = { ok: false, reason: "http", status: 503, retryAt: start + 30 * minute };
  clock.respondWith(blocked);
  await usage.refresh(signedIn(account));
  usage.clear();

  clock.respondWith(reading(start));
  const other = await usage.refresh(signedIn({ ...account, key: "personal" }));
  assert.ok(other.ok);
  assert.deepEqual(await usage.refresh(signedIn(account), true), blocked);
  assert.equal(usage.snapshot, undefined);
  assert.equal(clock.requests(), 2);

  clock.advance(30 * minute);
  const retried = await usage.refresh(signedIn(account));
  assert.ok(retried.ok);
  assert.equal(clock.requests(), 3);
});

test("authentication errors clear readings, and another account gets a fresh start", async () => {
  const clock = fixture();
  const { usage, account } = clock;
  await usage.refresh(signedIn(account));
  assert.ok(usage.snapshot);

  clock.respondWith({ ok: false, reason: "auth" });
  await usage.refresh(signedIn(account), true);
  const afterAuthFailure = usage.snapshot;
  assert.equal(afterAuthFailure, undefined);

  clock.respondWith(reading(start, 65));
  await usage.refresh(signedIn({ ...account, key: "personal" }));
  assert.equal(usage.snapshot?.limits[0].usedPercent, 65);
});

test("an unverified account drops the reading without sending a request", async () => {
  const clock = fixture();
  const { usage, account } = clock;
  await usage.refresh(signedIn(account));

  const failure: AccountResult = { ok: false, reason: "credentials" };
  assert.deepEqual(await usage.refresh(async () => failure), failure);
  assert.equal(usage.snapshot, undefined);
  assert.equal(clock.requests(), 1);
});

test("changing accounts aborts the old request and ignores its late response", async () => {
  const clock = fixture();
  const { usage, account } = clock;
  await usage.refresh(signedIn(account));

  const oldRequest = Promise.withResolvers<UsageResult>();
  let oldSignal: AbortSignal | undefined;
  const oldAccount: UsageAccount = {
    key: account.key,
    fetchUsage(signal) {
      oldSignal = signal;
      return oldRequest.promise;
    },
  };

  const previous = usage.refresh(signedIn(oldAccount), true);
  clock.respondWith(reading(start, 70));
  await usage.refresh(signedIn({ ...account, key: "personal" }));
  assert.ok(oldSignal?.aborted);

  oldRequest.resolve(reading(start, 10));
  assert.deepEqual(await previous, superseded);
  assert.equal(usage.snapshot?.limits[0].usedPercent, 70);
});

test("a cached answer for the old account is superseded once another account takes over", async () => {
  const clock = fixture();
  const { usage, account } = clock;
  await usage.refresh(signedIn(account));

  // The throttled check answers from the cache, so it has no request for the switch to abort.
  const old = usage.refresh(signedIn(account));
  const other = usage.refresh(signedIn({ ...account, key: "personal" }));

  assert.deepEqual(await old, superseded);
  const otherResult = await other;
  assert.ok(otherResult.ok);
  assert.equal(clock.requests(), 2);
});

test("clear() stops a check that is still resolving credentials", async () => {
  const clock = fixture();
  const { usage, account } = clock;
  const lookup = Promise.withResolvers<AccountResult>();

  const pending = usage.refresh(() => lookup.promise);
  usage.clear();
  lookup.resolve({ ok: true, account });

  assert.deepEqual(await pending, superseded);
  assert.equal(clock.requests(), 0);
  assert.equal(usage.snapshot, undefined);
});

test("clear() discards an in-flight request", async () => {
  const clock = fixture();
  const { usage, account } = clock;
  const response = Promise.withResolvers<UsageResult>();
  const started = Promise.withResolvers<void>();
  const slowAccount: UsageAccount = {
    key: account.key,
    fetchUsage() {
      started.resolve();
      return response.promise;
    },
  };

  const pending = usage.refresh(signedIn(slowAccount));
  await started.promise;
  usage.clear();
  response.resolve(reading(start));

  assert.deepEqual(await pending, superseded);
  assert.equal(usage.snapshot, undefined);
});

import assert from "node:assert/strict";
import test from "node:test";

import { parseRetryAfter, resolveUsageAccount } from "./client.ts";

type UsageContext = Parameters<typeof resolveUsageAccount>[0];

async function fetchUsage(ctx: UsageContext, signal: AbortSignal | undefined, request: typeof fetch) {
  const resolved = await resolveUsageAccount(ctx, request);
  if (!resolved.ok) return resolved;
  return resolved.account.fetchUsage(signal);
}

const auth = { chatgpt_account_id: "test-account", chatgpt_user_id: "test-user" };
const claims = { "https://api.openai.com/auth": auth };
const encodedClaims = Buffer.from(JSON.stringify(claims)).toString("base64url");
const token = `header.${encodedClaims}.signature`;

function context(): UsageContext {
  return {
    model: { provider: "openai-codex" } as UsageContext["model"],
    modelRegistry: {
      isUsingOAuth: () => true,
      getApiKeyAndHeaders: async () => ({
        ok: true,
        apiKey: token,
        headers: { "X-Unrelated": "omit" },
      }),
    },
  };
}

test("sends only the required headers to the fixed usage endpoint and parses the response", async () => {
  const primaryWindow = {
    limit_window_seconds: 900,
    used_percent: 100,
    reset_at: 1_798_761_600,
  };

  let requestUrl: unknown;
  let options: RequestInit | undefined;
  const request: typeof fetch = async (url, init) => {
    requestUrl = url;
    options = init;
    return Response.json({ rate_limit: { primary_window: primaryWindow } });
  };

  const result = await fetchUsage(context(), undefined, request);

  assert.equal(requestUrl, "https://chatgpt.com/backend-api/wham/usage");
  assert.equal(options?.redirect, "error");
  assert.ok(options?.signal);
  assert.deepEqual(options?.headers, {
    Authorization: `Bearer ${token}`,
    "ChatGPT-Account-Id": "test-account",
    Accept: "application/json",
  });

  assert.ok(result.ok);
  assert.deepEqual(result.snapshot.limits, [
    { kind: "window", windowSeconds: 900, usedPercent: 100, resetsAt: 1_798_761_600_000 },
  ]);
});

test("never sends a request for another provider, non-OAuth credentials or missing account claims", async () => {
  let requests = 0;
  const request = async () => {
    requests++;
    return Response.json({});
  };

  const noModel = context();
  noModel.model = undefined;
  const unsupported = await fetchUsage(noModel, undefined, request);
  assert.deepEqual(unsupported, { ok: false, reason: "unsupported" });

  const noOAuth = context();
  noOAuth.modelRegistry.isUsingOAuth = () => false;
  const unauthenticated = await fetchUsage(noOAuth, undefined, request);
  assert.deepEqual(unauthenticated, { ok: false, reason: "auth" });

  for (const apiKey of ["invalid", "header.invalid.signature", "header.e30.signature"]) {
    const ctx = context();
    ctx.modelRegistry.getApiKeyAndHeaders = async () => ({ ok: true, apiKey });

    const result = await fetchUsage(ctx, undefined, request);
    assert.deepEqual(result, { ok: false, reason: "auth" });
  }

  assert.equal(requests, 0);
});

test("credential lookup failures do not imply that the user needs to sign in again", async () => {
  const ctx = context();
  const expected = { ok: false, reason: "credentials" };

  ctx.modelRegistry.getApiKeyAndHeaders = async () => ({ ok: false, error: "private diagnostic" });
  assert.deepEqual(await resolveUsageAccount(ctx), expected);

  ctx.modelRegistry.getApiKeyAndHeaders = async () => {
    throw new Error("private diagnostic");
  };
  assert.deepEqual(await resolveUsageAccount(ctx), expected);
});

test("cache keys follow the user and workspace across OAuth token rotations", async () => {
  function resolveWith(claims: object, signature: string) {
    const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const apiKey = `header.${payload}.${signature}`;

    const ctx = context();
    ctx.modelRegistry.getApiKeyAndHeaders = async () => ({ ok: true, apiKey });
    return resolveUsageAccount(ctx);
  }

  async function keyFor(user: string, workspace: string, signature: string) {
    const auth = { chatgpt_user_id: user, chatgpt_account_id: workspace };
    const result = await resolveWith({ "https://api.openai.com/auth": auth }, signature);
    assert.ok(result.ok);
    return result.account.key;
  }

  const original = await keyFor("first", "work", "old");
  assert.equal(await keyFor("first", "work", "new"), original);
  assert.notEqual(await keyFor("second", "work", "new"), original);
  assert.notEqual(await keyFor("first", "personal", "new"), original);

  const withSubject = { sub: "first", "https://api.openai.com/auth": { chatgpt_account_id: "work" } };
  const subjectResult = await resolveWith(withSubject, "old");
  assert.ok(subjectResult.ok);

  const withoutUser = { "https://api.openai.com/auth": { chatgpt_account_id: "work" } };
  assert.deepEqual(await resolveWith(withoutUser, "old"), { ok: false, reason: "auth" });
});

test("Retry-After accepts seconds or an HTTP date and ignores expired or unusable deadlines", () => {
  const now = Date.UTC(2026, 11, 15, 16);
  const tomorrow = now + 86_400_000;
  assert.equal(parseRetryAfter("86400", now), tomorrow);
  assert.equal(parseRetryAfter(new Date(tomorrow).toUTCString(), now), tomorrow);

  const past = new Date(now - 60_000).toUTCString();
  for (const value of [null, "", "garbage", past, "0", "9999999999999999"]) {
    assert.equal(parseRetryAfter(value, now), undefined);
  }
});

test("classifies HTTP failures without returning the response body", async () => {
  const retryAt = Date.UTC(2099, 0, 1);
  function probe(status: number) {
    const response = new Response("private response", {
      status,
      headers: { "Retry-After": new Date(retryAt).toUTCString() },
    });
    return fetchUsage(context(), undefined, async () => response);
  }

  assert.deepEqual(await probe(401), { ok: false, reason: "auth" });
  assert.deepEqual(await probe(403), { ok: false, reason: "auth" });
  for (const status of [429, 503]) {
    assert.deepEqual(await probe(status), { ok: false, reason: "http", status, retryAt });
  }
  assert.deepEqual(await probe(200), { ok: false, reason: "invalid-response" });
});

test("a failed body cancellation preserves the server's retry instructions", async () => {
  const body = new ReadableStream({
    cancel() {
      throw new Error("already disconnected");
    },
  });
  const retryAt = Date.UTC(2099, 0, 1);
  const response = new Response(body, {
    status: 429,
    headers: { "Retry-After": new Date(retryAt).toUTCString() },
  });

  const result = await fetchUsage(context(), undefined, async () => response);
  assert.deepEqual(result, { ok: false, reason: "http", status: 429, retryAt });
});

test("distinguishes cancellation from network errors and unexpected JSON", async () => {
  const controller = new AbortController();
  const cancelled = await fetchUsage(context(), controller.signal, async (_url, init) => {
    controller.abort();
    init?.signal?.throwIfAborted();
    return Response.json({});
  });
  assert.deepEqual(cancelled, { ok: false, reason: "cancelled" });

  const failure = await fetchUsage(context(), undefined, async () => {
    throw new Error("private diagnostic");
  });
  assert.deepEqual(failure, { ok: false, reason: "network" });

  const unexpectedResponse = Response.json({ error: "unknown" });
  const unexpected = await fetchUsage(context(), undefined, async () => unexpectedResponse);
  assert.deepEqual(unexpected, { ok: false, reason: "invalid-response" });
});

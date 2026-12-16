import assert from "node:assert/strict";
import test from "node:test";

import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

import codexUsage from "./index.ts";

type Command = Parameters<ExtensionAPI["registerCommand"]>[1];
type Hook = (event: unknown, ctx: ExtensionCommandContext) => void;

function credentials(accountId: string) {
  const auth = { chatgpt_account_id: accountId, chatgpt_user_id: "user" };
  const claims = { "https://api.openai.com/auth": auth };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return { ok: true, apiKey: `header.${payload}.signature` };
}

function session() {
  const commands = new Map<string, Command>();
  const hooks = new Map<string, Hook>();
  codexUsage({
    on: (name: string, handler: Hook) => hooks.set(name, handler),
    registerCommand: (name: string, command: Command) => commands.set(name, command),
  } as unknown as ExtensionAPI);

  const messages: string[] = [];
  const statuses: (string | undefined)[] = [];
  const modelRegistry = {
    isUsingOAuth: () => true,
    getApiKeyAndHeaders: async () => credentials("fixture"),
  };
  const model = { provider: "openai-codex" };

  const ctx = {
    hasUI: true,
    mode: "tui",
    model,
    modelRegistry,
    ui: {
      theme: { fg: (_color: string, text: string) => text },
      setStatus(_key: string, status: string | undefined) {
        statuses.push(status);
      },
      notify(message: string) {
        messages.push(message);
      },
    },
  } as unknown as ExtensionCommandContext;

  return {
    model,
    modelRegistry,
    messages,
    statuses,
    footer: () => statuses.at(-1),
    check: () => commands.get("codex-usage")!.handler("", ctx),
    emit: (name: string) => hooks.get(name)!({}, ctx),
  };
}

test("a manual check shares the startup request, then refreshes even within a minute", async t => {
  const app = session();
  t.after(() => app.emit("session_shutdown"));

  const primary = {
    used_percent: 37,
    limit_window_seconds: 18_000,
    reset_at: Math.floor(Date.now() / 1000) + 3600,
  };
  const request = t.mock.method(globalThis, "fetch", async () => {
    return Response.json({ rate_limit: { primary_window: primary } });
  });

  app.emit("session_start");
  await app.check();
  assert.equal(request.mock.callCount(), 1);
  assert.equal(app.footer(), "codex 5h 37% │");
  assert.equal(app.messages.length, 1);
  assert.match(app.messages[0], /Remaining +63%/);

  request.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  await app.check();
  assert.equal(request.mock.callCount(), 2);
  assert.equal(app.footer(), "codex 5h 37% (stale) │");
  assert.match(app.messages[1], /HTTP 503/);
  assert.match(app.messages[1], /stale/);

  request.mock.mockImplementation(async () => new Response(null, { status: 401 }));
  await app.check();
  assert.equal(app.footer(), undefined);
  assert.match(app.messages[2], /\/login/);
  assert.doesNotMatch(app.messages[2], /37%/);
});

test("malformed limits keep the last reading stale, while absent limits replace it with N/A", async t => {
  const app = session();
  t.after(() => app.emit("session_shutdown"));
  const allowance = { used: "10", limit: "40", reset_at: Math.floor(Date.now() / 1000) + 3600 };
  const request = t.mock.method(globalThis, "fetch", async () => {
    return Response.json({ spend_control: { individual_limit: allowance } });
  });

  await app.check();
  assert.equal(app.footer(), "codex 25% · 10/40 cr │");

  request.mock.mockImplementation(async () => Response.json({ rate_limit: { primary_window: {} } }));
  await app.check();
  assert.equal(app.footer(), "codex 25% · 10/40 cr (stale) │");
  assert.match(app.messages[1], /unrecognized/);

  request.mock.mockImplementation(async () => Response.json({ rate_limit: null }));
  await app.check();
  assert.equal(app.footer(), "codex N/A │");
});

test("rate limiting is silent in the background and a manual check respects Retry-After", async t => {
  const app = session();
  t.after(() => app.emit("session_shutdown"));
  const started = Promise.withResolvers<void>();
  const request = t.mock.method(globalThis, "fetch", async () => {
    started.resolve();
    return new Response(null, { status: 429, headers: { "Retry-After": "120" } });
  });

  app.emit("agent_settled");
  await started.promise;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(request.mock.callCount(), 1);
  assert.equal(app.footer(), undefined);
  assert.deepEqual(app.messages, []);

  app.model.provider = "anthropic";
  app.emit("model_select");
  app.emit("agent_settled");
  assert.deepEqual(app.statuses, []);

  app.model.provider = "openai-codex";
  app.emit("model_select");
  await app.check();
  assert.equal(request.mock.callCount(), 1);
  assert.equal(app.messages.length, 1);
  assert.match(app.messages[0], /limiting usage checks/);
  assert.match(app.messages[0], /Retry \/codex-usage at /);
});

test("switching providers during a manual check discards the old notification and footer", async t => {
  const app = session();
  t.after(() => app.emit("session_shutdown"));
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<Response>();
  const request = t.mock.method(globalThis, "fetch", () => {
    started.resolve();
    return response.promise;
  });

  const pending = app.check();
  await started.promise;
  app.model.provider = "anthropic";
  app.emit("model_select");
  response.resolve(Response.json({ rate_limit: null }));
  await pending;
  assert.equal(app.footer(), undefined);
  assert.deepEqual(app.messages, []);

  await app.check();
  assert.match(app.messages[0], /openai-codex/);
  assert.equal(request.mock.callCount(), 1);
});

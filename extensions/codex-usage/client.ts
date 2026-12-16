import { createHash } from "node:crypto";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { parseUsage, type UsageSnapshot } from "./usage.ts";

export const CODEX_PROVIDER = "openai-codex";
const USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";

interface UsageContext {
  model: ExtensionContext["model"];
  modelRegistry: Pick<ExtensionContext["modelRegistry"], "isUsingOAuth" | "getApiKeyAndHeaders">;
}

type AccountFailure = { ok: false; reason: "unsupported" | "auth" | "credentials" };

export type UsageResult =
  | { ok: true; snapshot: UsageSnapshot }
  | AccountFailure
  | { ok: false; reason: "network" | "timeout" | "invalid-response" }
  | { ok: false; reason: "cancelled" }
  | { ok: false; reason: "http"; status: number; retryAt?: number };

export interface UsageAccount {
  key: string;
  fetchUsage: (signal?: AbortSignal) => Promise<UsageResult>;
}

export type AccountResult = { ok: true; account: UsageAccount } | AccountFailure;

function accountFromToken(token: string) {
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;

  try {
    const payload = Buffer.from(parts[1], "base64url").toString("utf8");
    const claims = JSON.parse(payload);
    const auth = claims?.["https://api.openai.com/auth"];
    const accountId = auth?.chatgpt_account_id;
    if (typeof accountId !== "string" || !accountId.trim()) return undefined;

    // The key must survive token rotation, and a workspace alone could mix up its users.
    const userId = auth.chatgpt_user_id || claims.sub;
    if (typeof userId !== "string" || !userId.trim()) return undefined;

    const identity = JSON.stringify([accountId, userId]);
    const key = createHash("sha256").update(identity).digest("hex");
    return { accountId, key };
  } catch {
    return undefined;
  }
}

/** Convert Retry-After once, so a cached failure keeps its original deadline. */
export function parseRetryAfter(header: string | null, now: number): number | undefined {
  if (!header) return undefined;

  const value = header.trim();
  let deadline: number;
  if (/^\d+$/.test(value)) {
    deadline = now + Number(value) * 1000;
  } else {
    deadline = Date.parse(value);
  }

  if (deadline <= now || Number.isNaN(new Date(deadline).getTime())) return undefined;
  return deadline;
}

function httpFailure(response: Response): UsageResult {
  const { status } = response;
  if (status === 401 || status === 403) return { ok: false, reason: "auth" };

  if (status === 429 || status === 503) {
    const retryAt = parseRetryAfter(response.headers.get("retry-after"), Date.now());
    if (retryAt !== undefined) return { ok: false, reason: "http", status, retryAt };
  }

  return { ok: false, reason: "http", status };
}

export async function resolveUsageAccount(
  { model, modelRegistry }: UsageContext,
  request: typeof fetch = fetch,
): Promise<AccountResult> {
  if (model?.provider !== CODEX_PROVIDER) return { ok: false, reason: "unsupported" };

  let token: string;
  try {
    if (!modelRegistry.isUsingOAuth(model)) return { ok: false, reason: "auth" };

    const auth = await modelRegistry.getApiKeyAndHeaders(model);
    if (!auth.ok) return { ok: false, reason: "credentials" };
    if (!auth.apiKey) return { ok: false, reason: "auth" };

    token = auth.apiKey;
  } catch {
    return { ok: false, reason: "credentials" };
  }

  const identity = accountFromToken(token);
  if (!identity) return { ok: false, reason: "auth" };

  const account: UsageAccount = {
    key: identity.key,
    fetchUsage: (signal) => requestUsage(request, token, identity.accountId, signal),
  };
  return { ok: true, account };
}

async function requestUsage(
  request: typeof fetch,
  token: string,
  accountId: string,
  signal?: AbortSignal,
): Promise<UsageResult> {
  if (signal?.aborted) return { ok: false, reason: "cancelled" };

  const timeout = AbortSignal.timeout(5000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  try {
    const response = await request(USAGE_URL, {
      headers: {
        Authorization: `Bearer ${token}`,
        "ChatGPT-Account-Id": accountId,
        Accept: "application/json",
      },
      redirect: "error",
      signal: requestSignal,
    });

    if (!response.ok) {
      try {
        await response.body?.cancel();
      } catch {
        // A cleanup error must not hide the HTTP status or Retry-After.
      }
      return httpFailure(response);
    }

    const payload = await response.json();
    const snapshot = parseUsage(payload);
    if (!snapshot) return { ok: false, reason: "invalid-response" };

    return { ok: true, snapshot };
  } catch (error) {
    if (signal?.aborted) return { ok: false, reason: "cancelled" };
    if (timeout.aborted) return { ok: false, reason: "timeout" };
    if (error instanceof SyntaxError) return { ok: false, reason: "invalid-response" };
    return { ok: false, reason: "network" };
  }
}

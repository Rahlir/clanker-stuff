/** fetchedAt and each limit's resetsAt use Unix milliseconds, like Date.now(). */
export interface UsageSnapshot {
  fetchedAt: number;
  limits: UsageLimit[];
}

export type UsageLimit =
  | {
      kind: "spend";
      unit: "credit" | "usd";
      used: number;
      limit: number;
      usedPercent: number;
      resetsAt: number;
    }
  | {
      kind: "window";
      windowSeconds: number;
      usedPercent: number;
      resetsAt: number;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function parseResetTime(seconds: unknown): number | undefined {
  if (!isPositiveInteger(seconds)) return undefined;

  const milliseconds = seconds * 1000;
  const date = new Date(milliseconds);
  if (Number.isNaN(date.getTime())) return undefined;

  return milliseconds;
}

function parseAmount(value: unknown): number | undefined {
  if (typeof value === "string") {
    if (!/^\d+(?:\.\d+)?$/.test(value)) return undefined;
    value = Number(value);
  }

  return isNonNegativeNumber(value) ? value : undefined;
}

function parseSpend(value: unknown): UsageLimit | undefined {
  if (!isRecord(value)) return undefined;

  // Codex defaults allowances without an explicit unit to credits.
  const unit = value.unit ?? "credit";
  if (unit !== "credit" && unit !== "usd") return undefined;

  const used = parseAmount(value.used);
  const limit = parseAmount(value.limit);
  if (used === undefined || limit === undefined || limit === 0) return undefined;

  const resetsAt = parseResetTime(value.reset_at);
  if (resetsAt === undefined) return undefined;

  // OpenAI rounds used_percent to a whole percent even when the amounts have decimals.
  const usedPercent = (used / limit) * 100;
  if (!Number.isFinite(usedPercent)) return undefined;

  return { kind: "spend", unit, used, limit, usedPercent, resetsAt };
}

function parseWindow(value: unknown): UsageLimit | undefined {
  if (!isRecord(value)) return undefined;

  const windowSeconds = value.limit_window_seconds;
  if (!isPositiveInteger(windowSeconds)) return undefined;

  const usedPercent = value.used_percent;
  if (!isNonNegativeNumber(usedPercent)) return undefined;

  const resetsAt = parseResetTime(value.reset_at);
  if (resetsAt === undefined) return undefined;

  return { kind: "window", windowSeconds, usedPercent, resetsAt };
}

/** Missing limits give an empty snapshot. Unreadable limits must not replace a good reading. */
export function parseUsage(payload: unknown, fetchedAt = Date.now()): UsageSnapshot | undefined {
  if (!isRecord(payload)) return undefined;
  if (!("spend_control" in payload) && !("rate_limit" in payload)) return undefined;

  const limits: UsageLimit[] = [];
  let malformed = false;

  const spendControl = payload.spend_control;
  if (isRecord(spendControl)) {
    const spend = parseSpend(spendControl.individual_limit);
    if (spend) limits.push(spend);
    else if (spendControl.individual_limit != null) malformed = true;
  } else if (spendControl != null) {
    malformed = true;
  }

  const rateLimit = payload.rate_limit;
  if (isRecord(rateLimit)) {
    const windows = [rateLimit.primary_window, rateLimit.secondary_window];
    for (const window of windows) {
      if (window == null) continue;
      const limit = parseWindow(window);
      if (limit) limits.push(limit);
      else malformed = true;
    }
  } else if (rateLimit != null) {
    malformed = true;
  }

  if (malformed && limits.length === 0) return undefined;
  return { fetchedAt, limits };
}

import type { CheckResult } from "./refresh.ts";
import type { UsageLimit, UsageSnapshot } from "./usage.ts";

type SpendLimit = Extract<UsageLimit, { kind: "spend" }>;
type UsageColor = "dim" | "warning" | "error";

interface FooterOptions {
  stale?: boolean;
  color?: (color: UsageColor, text: string) => string;
}

const wholeCredits = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const preciseCredits = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const percentages = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const resetDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function percentage(usedPercent: number): string {
  const rounded = percentages.format(usedPercent);
  if (rounded === "100" && usedPercent < 100) return ">99.9%";
  return rounded + "%";
}

function usageColor(usedPercent: number): UsageColor {
  const displayedPercent = Math.round(usedPercent * 10) / 10;
  if (displayedPercent >= 90) return "error";
  if (displayedPercent >= 75) return "warning";
  return "dim";
}

function duration(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  const remainder = seconds % 60;

  const parts: string[] = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  if (remainder) parts.push(`${remainder}s`);
  return parts.join("");
}

function countdown(milliseconds: number): string {
  if (milliseconds < 60_000) return "<1m";

  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1440) return duration(minutes * 60);

  const hours = Math.floor(minutes / 60);
  return duration(hours * 3600);
}

function compactSpend(limit: SpendLimit): string {
  if (limit.unit === "usd") {
    return `${dollars.format(limit.used)}/${dollars.format(limit.limit)}`;
  }

  return `${wholeCredits.format(limit.used)}/${wholeCredits.format(limit.limit)} cr`;
}

export function formatFooter(snapshot: UsageSnapshot, options: FooterOptions = {}): string {
  const color = options.color ?? ((_color: UsageColor, text: string) => text);
  const dim = (text: string) => color("dim", text);
  const separator = dim(" · ");
  const parts: string[] = [];
  let spend: string | undefined;

  for (const limit of snapshot.limits) {
    const percent = percentage(limit.usedPercent);
    const label = color(usageColor(limit.usedPercent), percent);

    if (limit.kind === "window") {
      const window = duration(limit.windowSeconds);
      parts.push(`${dim(window)} ${label}`);
    } else if (snapshot.limits.length === 1) {
      spend = label + separator + dim(compactSpend(limit));
    } else {
      const unit = limit.unit === "usd" ? "USD" : "credits";
      spend = `${dim(unit)} ${label}`;
    }
  }

  if (spend) parts.push(spend);
  const summary = parts.join(separator) || dim("N/A");
  const suffix = options.stale ? dim(" (stale)") : "";
  return summary + suffix;
}

function spendDetails(limit: SpendLimit): string[] {
  const credits = limit.unit === "credit";
  const amounts = credits ? preciseCredits : dollars;
  const used = amounts.format(limit.used);
  const total = amounts.format(limit.limit);
  const remaining = amounts.format(Math.max(0, limit.limit - limit.used));
  const unit = credits ? " credits" : "";

  return [
    credits ? "Individual credit allowance" : "Individual spending limit",
    `  Used       ${used} / ${total}${unit} (${percentage(limit.usedPercent)})`,
    `  Remaining  ${remaining}${unit}`,
  ];
}

export function formatFailure(failure: Extract<CheckResult, { ok: false }>): string {
  switch (failure.reason) {
    case "unsupported":
      return "Select an openai-codex model with /model to check Codex usage.";
    case "auth":
      return "Could not authenticate with Codex. Sign in with /login and try again.";
    case "credentials":
      return "Pi could not resolve your Codex credentials. Check your connection and try again.";
    case "timeout":
      return "The Codex usage request timed out. Try again in a moment.";
    case "network":
      return "Could not reach OpenAI. Check your connection and try again.";
    case "http": {
      const message = failure.status === 429
        ? "OpenAI is limiting usage checks."
        : `OpenAI returned HTTP ${failure.status} for the Codex usage request.`;
      if (failure.retryAt === undefined) return message;

      const retryTime = new Date(failure.retryAt).toLocaleString("en-US");
      return `${message} Retry /codex-usage at ${retryTime}.`;
    }
    case "invalid-response":
      return "OpenAI returned an unrecognized Codex usage response.";
  }
}

export function formatDetails(snapshot: UsageSnapshot, now = Date.now()): string {
  const sections = ["Codex usage"];
  if (!snapshot.limits.length) sections.push("No measurable limits.");

  for (const limit of snapshot.limits) {
    let lines: string[];
    if (limit.kind === "spend") {
      lines = spendDetails(limit);
    } else {
      const remainingPercent = Math.max(0, 100 - limit.usedPercent);
      lines = [
        `${duration(limit.windowSeconds)} limit`,
        `  Used       ${percentage(limit.usedPercent)}`,
        `  Remaining  ${percentage(remainingPercent)}`,
      ];
    }

    const remaining = limit.resetsAt - now;
    const reset = remaining > 0 ? countdown(remaining) : "reset passed, refresh needed";
    lines.push(`  Resets     ${resetDate.format(limit.resetsAt)} (${reset})`);
    sections.push(lines.join("\n"));
  }

  const age = now - snapshot.fetchedAt;
  sections.push(age < 60_000 ? "Updated just now" : `Updated ${countdown(age)} ago`);
  return sections.join("\n\n");
}

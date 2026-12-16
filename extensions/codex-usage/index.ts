import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { footerSegment } from "../../lib/footer-status.ts";

import { CODEX_PROVIDER, resolveUsageAccount } from "./client.ts";
import { formatDetails, formatFailure, formatFooter } from "./format.ts";
import { type CheckResult, UsageRefresh } from "./refresh.ts";

const STATUS_KEY = "codex-usage";

function isTui(ctx: ExtensionContext): boolean {
  return ctx.hasUI && ctx.mode === "tui";
}

export default function codexUsage(pi: ExtensionAPI) {
  const usage = new UsageRefresh();
  let timer: ReturnType<typeof setInterval> | undefined;
  let lastStatus: string | undefined;

  function clearFooter(ctx: ExtensionContext) {
    clearInterval(timer);
    timer = undefined;
    if (lastStatus === undefined) return;

    lastStatus = undefined;
    if (isTui(ctx)) ctx.ui.setStatus(STATUS_KEY, undefined);
  }

  function render(ctx: ExtensionContext) {
    if (!isTui(ctx)) return;

    const snapshot = usage.snapshot;
    if (!snapshot) {
      clearFooter(ctx);
      return;
    }

    const summary = formatFooter(snapshot, {
      stale: usage.stale,
      color: (color, text) => ctx.ui.theme.fg(color, text),
    });
    const status = footerSegment(ctx.ui.theme, "codex", summary);
    if (status !== lastStatus) {
      ctx.ui.setStatus(STATUS_KEY, status);
      lastStatus = status;
    }

    // A reset can pass while idle. Only redraw locally until the next activity.
    if (!timer) {
      timer = setInterval(() => render(ctx), 60_000);
      timer.unref();
    }
  }

  function deactivate(ctx: ExtensionContext) {
    usage.clear();
    clearFooter(ctx);
  }

  function showResult(ctx: ExtensionContext, result: CheckResult) {
    if (result.ok) {
      ctx.ui.notify(formatDetails(result.snapshot), "info");
      return;
    }

    const message = formatFailure(result);
    const cached = usage.snapshot;
    if (!cached) {
      ctx.ui.notify(message, "warning");
      return;
    }

    const details = formatDetails(cached);
    ctx.ui.notify(`${message}\nLast successful reading (stale):\n\n${details}`, "warning");
  }

  async function refresh(ctx: ExtensionContext, source: "activity" | "command") {
    const manual = source === "command";
    const result = await usage.refresh(() => resolveUsageAccount(ctx), manual);
    if (!result.ok && result.reason === "superseded") return;

    render(ctx);
    if (manual) showResult(ctx, result);
  }

  function onActivity(ctx: ExtensionContext) {
    if (!isTui(ctx)) return;

    if (ctx.model?.provider !== CODEX_PROVIDER) {
      deactivate(ctx);
      return;
    }

    void refresh(ctx, "activity").catch(() => {
      // A footer update must never interrupt the session.
    });
  }

  pi.registerCommand("codex-usage", {
    description: "Refresh Codex usage and show allowances, remaining usage, and reset times",
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) return;
      await refresh(ctx, "command");
    },
  });

  pi.on("session_start", (_event, ctx) => onActivity(ctx));
  pi.on("model_select", (_event, ctx) => onActivity(ctx));
  pi.on("agent_settled", (_event, ctx) => onActivity(ctx));
  pi.on("session_shutdown", (_event, ctx) => deactivate(ctx));
}

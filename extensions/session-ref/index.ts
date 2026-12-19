/**
 * session-ref
 *
 * Shows the session's pi-sessions ref (`S261113-1850`) in the footer and copies
 * it with `/copy-session-ref`, so the user can hand it to another session,
 * which reads it with `piss show <ref>` without building a corpus or searching
 * for the session.
 */

import { join } from "node:path";

import { copyToClipboard, type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";

import { footerSegment } from "../../lib/footer-status.ts";

import { currentRef } from "./ref.ts";

const STATUS_KEY = "session-ref";

export default function (pi: ExtensionAPI) {
  // The footer outlives this instance: after /new, /resume, /fork or /reload a
  // lookup still in flight must not overwrite the next session's ref.
  let live = true;

  /** Recomputes the ref and updates the footer; undefined when the session has no file or no UI. */
  const refresh = async (ctx: ExtensionContext): Promise<string | undefined> => {
    const header = ctx.sessionManager.getHeader();
    const file = ctx.sessionManager.getSessionFile();
    if (!ctx.hasUI || !header || !file) return undefined;
    const ref = await currentRef(join(getAgentDir(), "sessions"), file, header);
    if (live) {
      const theme = ctx.ui.theme;
      ctx.ui.setStatus(STATUS_KEY, footerSegment(theme, "ref", theme.fg("dim", ref)));
    }
    return ref;
  };

  const refreshQuietly = (ctx: ExtensionContext) =>
    void refresh(ctx).catch(() => {
      // A footer hint is not worth an error; the status stays as it was.
    });

  pi.on("session_start", (_event, ctx) => refreshQuietly(ctx));
  // A same-minute session that reaches disk later can turn this ref into ...b.
  pi.on("agent_settled", (_event, ctx) => refreshQuietly(ctx));
  pi.on("session_shutdown", () => {
    live = false;
  });

  pi.registerCommand("copy-session-ref", {
    description: "Copy this session's pi-sessions ref to the clipboard",
    handler: async (_args, ctx) => {
      try {
        // Recomputed rather than read off the footer, which may predate a late ...b.
        const ref = await refresh(ctx);
        if (!ref) {
          ctx.ui.notify("This session has no file, so it has no ref", "warning");
          return;
        }
        await copyToClipboard(ref);
        ctx.ui.notify(`Copied ${ref} to the clipboard`, "info");
      } catch (err) {
        ctx.ui.notify(`Could not copy the session ref: ${err instanceof Error ? err.message : String(err)}`, "error");
      }
    },
  });
}

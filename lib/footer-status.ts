import type { Theme } from "@earendil-works/pi-coding-agent";

/**
 * Formats one extension's entry for pi's footer status line (`ctx.ui.setStatus`).
 *
 * pi joins all entries with a single space and strips any padding, so
 * neighbors run together. Each entry therefore names its owner and closes with
 * its own divider, leaving `·` for separating parts within one entry. `value`
 * arrives already styled by the caller.
 *
 * tmobile-clanker-stuff keeps a copy in `extensions/keystone-gateway/`; change
 * both together.
 */
export function footerSegment(theme: Pick<Theme, "fg">, label: string, value: string): string {
  const name = theme.fg("muted", label);
  const divider = theme.fg("borderMuted", "│");
  return `${name} ${value} ${divider}`;
}

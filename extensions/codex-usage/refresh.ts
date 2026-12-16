import type { AccountResult, UsageAccount, UsageResult } from "./client.ts";
import type { UsageSnapshot } from "./usage.ts";

const MINUTE = 60_000;
const MAX_BACKOFF = 15 * MINUTE;

const SUPERSEDED = { ok: false, reason: "superseded" } as const;

type HttpFailure = Extract<UsageResult, { reason: "http" }>;

/** A result worth showing. A request cancelled by UsageRefresh is reported as superseded. */
export type CheckResult = Exclude<UsageResult, { reason: "cancelled" }>;

export type RefreshResult = CheckResult | typeof SUPERSEDED;

/** Calls come from session events. A deadline never schedules a request on its own. */
export class UsageRefresh {
  private readonly now: () => number;
  // Bumped only by clear(), so deactivating also stops checks that are still resolving credentials.
  private epoch = 0;
  private accountKey?: string;
  private pending?: { controller: AbortController; result: Promise<RefreshResult> };
  private lastResult?: CheckResult;
  private lastSuccess?: UsageSnapshot;
  private nextAttempt = 0;
  // Hiding the footer drops the reading, but doesn't lift a server-imposed delay.
  private readonly retries = new Map<string, HttpFailure>();
  private backoff = MINUTE;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  get snapshot(): UsageSnapshot | undefined {
    return this.lastSuccess;
  }

  get stale(): boolean {
    if (!this.lastSuccess) return false;
    if (!this.lastResult?.ok) return true;

    const now = this.now();
    return this.lastSuccess.limits.some(limit => limit.resetsAt <= now);
  }

  /** Returns "superseded" if clear() ran or another account took over while it waited. */
  async refresh(resolveAccount: () => Promise<AccountResult>, force = false): Promise<RefreshResult> {
    const epoch = this.epoch;
    const resolved = await resolveAccount();
    if (epoch !== this.epoch) return SUPERSEDED;

    if (!resolved.ok) {
      // Without a verified account, the cached reading might belong to another user.
      this.reset();
      return resolved;
    }

    const { account } = resolved;
    if (account.key !== this.accountKey) {
      this.reset();
      this.accountKey = account.key;
    }

    const result = await this.request(account, force);
    const replaced = epoch !== this.epoch || account.key !== this.accountKey;
    if (replaced) return SUPERSEDED;

    return result;
  }

  clear(): void {
    this.epoch++;
    this.reset();
  }

  private reset(): void {
    this.pending?.controller.abort();
    this.pending = undefined;
    this.accountKey = undefined;
    this.lastResult = undefined;
    this.lastSuccess = undefined;
    this.nextAttempt = 0;
    this.backoff = MINUTE;
  }

  private async request(account: UsageAccount, force: boolean): Promise<RefreshResult> {
    if (this.pending) return this.pending.result;

    const now = this.now();
    for (const [key, failure] of this.retries) {
      if (failure.retryAt === undefined || failure.retryAt <= now) this.retries.delete(key);
    }

    const blocked = this.retries.get(account.key);
    if (blocked) return blocked;

    if (!force && this.lastResult && now < this.nextAttempt) return this.lastResult;

    const controller = new AbortController();
    const result = this.load(account, controller.signal).finally(() => {
      if (this.pending?.controller === controller) this.pending = undefined;
    });
    this.pending = { controller, result };
    return result;
  }

  private async load(account: UsageAccount, signal: AbortSignal): Promise<RefreshResult> {
    let result: UsageResult;
    try {
      result = await account.fetchUsage(signal);
    } catch {
      result = { ok: false, reason: "network" };
    }

    // An old request can finish after reset(), even if the transport ignored cancellation.
    if (signal.aborted) return SUPERSEDED;
    if (!result.ok && result.reason === "cancelled") return SUPERSEDED;

    const now = this.now();
    this.lastResult = result;

    if (result.ok) {
      this.lastSuccess = result.snapshot;
      this.nextAttempt = now + MINUTE;
      this.backoff = MINUTE;
      return result;
    }

    if (result.reason === "auth") {
      this.lastSuccess = undefined;
    }
    if (result.reason === "http" && result.retryAt !== undefined) {
      this.retries.set(account.key, result);
    }

    this.nextAttempt = now + this.backoff;
    this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF);
    return result;
  }
}

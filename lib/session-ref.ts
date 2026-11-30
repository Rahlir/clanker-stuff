/**
 * The pi-sessions ref format, shared by the pi-sessions scripts (`piss`) and
 * the `session-ref` extension, so the footer shows exactly what `piss show`
 * accepts.
 *
 * Plain Node runs this file through type stripping: keep it dependency-free
 * and limited to erasable TypeScript.
 */

export interface RefSession {
  path: string;
  id: string;
  created: string | Date;
}

interface DatedSession {
  path: string;
  id: string;
  ms: number;
}

/**
 * Stable session refs keyed by path: `S` + local creation time as YYMMDD-HHMM,
 * with b, c, ... for sessions created in the same minute. Pass every known
 * session, not just the ones in a build range, so a ref never depends on the
 * range.
 */
export function assignRefs(sessions: Iterable<RefSession>): Map<string, string> {
  const byMinute = new Map<string, DatedSession[]>();
  for (const session of sessions) {
    const id = String(session.id);
    const ms = new Date(session.created).getTime();
    const base = minuteRef(ms, id);

    const group = byMinute.get(base) ?? [];
    group.push({ path: session.path, id, ms });
    byMinute.set(base, group);
  }

  const refs = new Map<string, string>();
  for (const [base, group] of byMinute) {
    group.sort(byCreation);
    group.forEach((session, index) => refs.set(session.path, base + suffix(index)));
  }
  return refs;
}

/** `S` + local YYMMDD-HHMM, or `Sx` + the id's start when the time is unreadable. */
function minuteRef(ms: number, id: string): string {
  if (Number.isNaN(ms)) return `Sx${id.slice(0, 8)}`;

  const d = new Date(ms);
  const date = twoDigits(d.getFullYear() % 100) + twoDigits(d.getMonth() + 1) + twoDigits(d.getDate());
  const time = twoDigits(d.getHours()) + twoDigits(d.getMinutes());
  return `S${date}-${time}`;
}

/** Earliest first; ties go by id, so the order never depends on input order. */
function byCreation(a: DatedSession, b: DatedSession): number {
  // NaN for unreadable times, which then fall through to the id.
  const byTime = a.ms - b.ms;
  if (byTime) return byTime;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/** Nothing for the first session in a minute, then b to z, then x26, x27, ... */
function suffix(index: number): string {
  if (index === 0) return "";
  if (index < 26) return String.fromCharCode("a".charCodeAt(0) + index);
  return `x${index}`;
}

function twoDigits(n: number): string {
  return String(n).padStart(2, "0");
}

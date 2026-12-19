# pi session-ref Extension

Shows the session's [pi-sessions](../../skills/pi-sessions/SKILL.md) ref in the
footer as `ref S261113-1850 │`, and `/copy-session-ref` copies it to the
clipboard. Give it to another session (for example `/check-swarm-findings
S261113-1850`) and that session reads the transcript with `piss show <ref>`,
with no corpus build and no search.

## Behavior

- The ref is the one `piss show` accepts, same-minute suffix (`b`, `c`, ...)
  included. Both use `lib/session-ref.ts`.
- It is computed at session start and after every agent run, from the headers
  of sessions created in the same minute. A session created earlier in the same
  minute but written to disk later turns this ref into `...b`; the footer
  catches up after the next run.
- It follows `/new`, `/resume`, `/fork` and `/reload`.
- Sessions without a file (`--no-session`, `code_review` reviewers) and
  sessions without a UI (print and JSON mode) show nothing.
- A new session's ref is shown before pi writes its file, which happens with
  the first prompt; until then `piss show` cannot find it.

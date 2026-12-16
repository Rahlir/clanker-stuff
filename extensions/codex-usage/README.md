# pi codex-usage extension

Select an `openai-codex` model signed in through `/login` to see how much of
your account allowance you've used. No configuration is needed.

| Limits reported by OpenAI | Example footer |
| --- | --- |
| Individual credit allowance | `codex 49.7% · 1,243/2,500 cr │` |
| Time windows | `codex 5h 37% · 7d 62% │` |
| Both | `codex 5h 37% · 7d 62% · credits 49.7% │` |
| No measurable limits | `codex N/A │` |

The footer also supports USD budgets. Each percentage changes to the theme's
warning color at 75% and error color at 90%.

## /codex-usage

Run `/codex-usage` to refresh immediately and see amounts used and remaining,
local reset times, and countdowns. The command shares any pending request
and bypasses the local refresh delay.

## Automatic checks

Starting or switching sessions, reloading pi, or switching back to Codex starts
a fresh check. After the agent finishes, the footer refreshes at most once a
minute. It never polls while idle. Switching providers hides the footer.

- A passed reset, failed request, or unreadable response marks the last reading
  `(stale)`. The delay between automatic attempts doubles after each failure,
  from one minute up to 15 minutes.
- If OpenAI sends `Retry-After` with HTTP 429 or 503, even manual checks wait.
  Switching providers and back preserves this deadline for the same account
  within the session. Run `/codex-usage` to see the local retry time.
- If authentication fails, pi can't verify the account, or the account changes,
  the extension clears the previous reading. Background failures stay quiet.

## Data access

The extension uses pi's OAuth credentials to read
`https://chatgpt.com/backend-api/wham/usage`. This is an internal OpenAI
endpoint and may change. The extension keeps readings in memory only.

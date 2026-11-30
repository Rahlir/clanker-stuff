---
name: librarian
description: "Cache and refresh remote git repositories under ~/.cache/checkouts/<host>/<org>/<repo> so future references can reuse a local copy. Works over HTTPS and SSH, including private and SSH-only hosts. Use this skill when the user points you to a remote git repository as reference or you encountered a remote git repo through other means."
compatibility: Requires bash and git. SSH access needs a key loaded in ssh-agent (no interactive prompts).
---

# Librarian

Keeps one reusable, partial (`--filter=blob:none`) checkout per remote repo at
a stable path, refreshed at most every 5 minutes.

## Resolve a repo

```bash
scripts/checkout.sh <repo> --path-only
```

Run it by its absolute path from any directory; do not `cd` into the skill.
`<repo>` can be any of:

| Form | Example |
|------|---------|
| `owner/repo` (GitHub by default) | `mitsuhiko/minijinja` |
| host path | `gitlab.example.com/group/sub/repo` |
| HTTPS URL, deep links included | `https://github.com/o/r/tree/main/src`, `https://gitlab.example.com/g/r/-/blob/main/x` |
| SSH URL | `git@gitlab.example.com:g/r.git`, `ssh://git@host:2222/g/r.git` |

The path is always `~/.cache/checkouts/<host>/<org path>/<repo>`, whatever form
or transport you used. Call the script again on every later reference: it
reuses the checkout and refreshes it when stale. `--force-update` refreshes now.

## Deep links

The checkout tracks the default branch; the ref, file or PR in a deep link is
dropped. Read what the link points at without touching the worktree:

- Branch, tag or SHA: `git -C <path> show <ref>:<file>`, where a branch is
  `origin/<branch>`.
- GitHub PR: `git -C <path> fetch origin pull/<n>/head`, then read
  `FETCH_HEAD:<file>`. GitLab MR: `merge-requests/<n>/head`.

On a host without `gitlab` in its name, a web path whose third segment is
`tree`, `wiki`, `releases` or a similar keyword is read as a deep link. Pass a
GitLab subgroup project on such a host as its SSH URL or a `/-/` link.

## Transport

- SSH inputs try SSH first, all other inputs try HTTPS first. Either falls back
  to the other, so `owner/repo` works for private and SSH-only repos too.
- An existing checkout keeps its origin URL. If fetching from it fails, the
  script tries the other transport and keeps whichever works.
- Prompts are disabled. A host that needs a password or an unknown host key
  fails fast; the error shows each URL that was tried.

## Failure modes

| Output | Meaning |
|--------|---------|
| `warning: refresh failed, using the cached checkout as is` (exit 0) | Offline or auth broke; the path is still printed and usable, possibly stale. Tell the user if freshness matters. |
| `error: clone failed over every transport` (exit 3) | No local copy and no working transport. Show the user the per-URL errors; do not retry with ad-hoc `git clone`. |

## If edits are needed

Do not edit in the shared cache. Create a separate worktree or copy for
task-specific modifications.

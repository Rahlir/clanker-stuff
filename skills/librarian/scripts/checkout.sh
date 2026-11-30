#!/usr/bin/env bash
# Derived from the librarian skill in https://github.com/mitsuhiko/agent-stuff
# (Apache-2.0, see ../LICENSE). Changed: SSH transport support (input transport
# is kept, HTTPS and SSH fall back to each other), existing origins are no
# longer rewritten to HTTPS, a failed refresh still prints the cached path,
# moved upstream tags no longer fail the fetch, HTTPS ports are kept, paths
# cannot escape the cache root, and deep-link parsing is host-aware (GitLab /-/
# links, owner/repo-only hosts, none for SSH URLs).
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: checkout.sh <repo> [options]

Ensure a cached checkout exists at:
  ~/.cache/checkouts/<host>/<org>/<repo>

Examples:
  checkout.sh mitsuhiko/minijinja
  checkout.sh github.com/mitsuhiko/minijinja
  checkout.sh https://github.com/mitsuhiko/minijinja
  checkout.sh git@github.com:mitsuhiko/minijinja.git

Transport: SSH inputs (git@host:..., ssh://...) try SSH first, everything else
tries HTTPS first; either falls back to the other. An existing checkout keeps
its origin URL unless it stops working.

Options:
  --path-only                 Print only the checkout path.
  --force-update              Always fetch from origin and attempt fast-forward.
  --update-interval <secs>    Minimum seconds between updates (default: 300).

Environment:
  LIBRARIAN_CACHE_ROOT        Override cache root (default: ~/.cache/checkouts)
  LIBRARIAN_DEFAULT_HOST      Host for owner/repo shorthand (default: github.com)
  LIBRARIAN_UPDATE_INTERVAL   Default update interval in seconds
EOF
}

if [[ $# -lt 1 ]]; then
  usage
  exit 1
fi

repo_input=""
path_only=0
force_update=0
update_interval="${LIBRARIAN_UPDATE_INTERVAL:-300}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --path-only)
      path_only=1
      shift
      ;;
    --force-update)
      force_update=1
      shift
      ;;
    --update-interval)
      if [[ $# -lt 2 ]]; then
        echo "error: --update-interval expects a value" >&2
        exit 2
      fi
      update_interval="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --)
      shift
      if [[ $# -gt 0 && -z "$repo_input" ]]; then
        repo_input="$1"
        shift
      fi
      if [[ $# -gt 0 ]]; then
        echo "error: unexpected argument: $1" >&2
        exit 2
      fi
      ;;
    -*)
      echo "error: unknown option: $1" >&2
      exit 2
      ;;
    *)
      if [[ -z "$repo_input" ]]; then
        repo_input="$1"
      else
        echo "error: unexpected argument: $1" >&2
        exit 2
      fi
      shift
      ;;
  esac
done

if [[ -z "$repo_input" ]]; then
  echo "error: repository is required" >&2
  exit 2
fi

if ! [[ "$update_interval" =~ ^[0-9]+$ ]]; then
  echo "error: update interval must be a non-negative integer" >&2
  exit 2
fi

trim() {
  local s="$1"
  s="${s#"${s%%[![:space:]]*}"}"
  s="${s%"${s##*[![:space:]]}"}"
  printf '%s' "$s"
}

is_ssh_url() {
  case "$1" in
    ssh://*) return 0 ;;
    *://*) return 1 ;;
    *@*:*) return 0 ;;
    *) return 1 ;;
  esac
}

# Prints host, org and repo on separate lines. This triple is the cache key, so
# it must not depend on the transport: git@h:o/r, ssh://h/o/r and https://h/o/r
# all map to the same checkout.
parse_repo() {
  local input host path first rest web=1
  input="$(trim "$1")"
  input="${input%%\?*}"
  input="${input%%#*}"

  if [[ "$input" == -* ]]; then
    echo "error: repository must not start with -: $input" >&2
    return 1
  fi

  case "$input" in
    ssh://* )
      web=0
      rest="${input#ssh://}"
      host="${rest%%/*}"
      path="${rest#*/}"
      ;;
    http://*|https://* )
      rest="${input#*://}"
      host="${rest%%/*}"
      path="${rest#*/}"
      ;;
    *@*:* )
      web=0
      host="${input%%:*}"
      path="${input#*:}"
      ;;
    */* )
      first="${input%%/*}"
      if [[ "$first" == *.* || "$first" == localhost ]]; then
        host="$first"
        path="${input#*/}"
      else
        host="${LIBRARIAN_DEFAULT_HOST:-github.com}"
        path="$input"
      fi
      ;;
    * )
      echo "error: unsupported repository format: $input" >&2
      return 1
      ;;
  esac

  host="${host##*@}"
  host="${host%%:*}"
  path="${path#/}"
  path="${path%/}"

  local parts
  IFS='/' read -r -a parts <<< "$path"
  if (( web )) && [[ ${#parts[@]} -ge 3 ]]; then
    case "$host" in
      github.com|bitbucket.org|codeberg.org)
        # These hosts have no subgroups: anything past owner/repo is a deep link.
        path="${parts[0]}/${parts[1]}"
        ;;
      *)
        # GitLab puts every deep link behind /-/, and its subgroups make
        # group/project/<keyword> a valid project path.
        if [[ "$path" == */-/* ]]; then
          path="${path%%/-/*}"
        elif [[ "$host" != *gitlab* ]]; then
          case "${parts[2]}" in
            tree|blob|blame|raw|commit|commits|pull|pulls|issues|actions|releases|tags|compare|wiki|src)
              path="${parts[0]}/${parts[1]}"
              ;;
          esac
        fi
        ;;
    esac
  fi

  path="${path%.git}"

  IFS='/' read -r -a parts <<< "$path"
  if [[ ${#parts[@]} -lt 2 ]]; then
    echo "error: repository path must contain at least org/repo: $path" >&2
    return 1
  fi

  # Host and path segments become directories under the cache root, so a slash,
  # leading dash, ., or .. would escape it or look like a flag to git/rmdir.
  case "$host" in
    ''|.|..|*/*|-*)
      echo "error: invalid host in repository: $input" >&2
      return 1
      ;;
  esac
  local segment
  for segment in "${parts[@]}"; do
    case "$segment" in
      ''|.|..)
        echo "error: empty, . or .. path segment in repository: $input" >&2
        return 1
        ;;
    esac
  done

  local last_index=$(( ${#parts[@]} - 1 ))
  local repo="${parts[$last_index]}"
  local org_parts=("${parts[@]:0:$last_index}")
  local org
  org="$(IFS='/'; echo "${org_parts[*]}")"

  printf '%s\n%s\n%s\n' "$host" "$org" "$repo"
}

parsed="$(parse_repo "$repo_input")"
{ read -r host; read -r org; read -r repo; } <<< "$parsed"

cache_root="${LIBRARIAN_CACHE_ROOT:-$HOME/.cache/checkouts}"
checkout_path="$cache_root/$host/$org/$repo"

repo_input="$(trim "$repo_input")"
# The cache key drops the port, but an HTTPS input's port is needed to reach
# the host. Userinfo stays dropped so a pasted token never lands in .git/config.
https_host="$host"
if [[ "$repo_input" == https://* ]]; then
  https_host="${repo_input#https://}"
  https_host="${https_host%%/*}"
  https_host="${https_host##*@}"
fi
https_url="https://$https_host/$org/$repo.git"

if is_ssh_url "$repo_input"; then
  # Keep the exact SSH URL: it may carry a non-default user or port.
  ssh_url="${repo_input%%\?*}"
  ssh_url="${ssh_url%%#*}"
  urls=("$ssh_url" "$https_url")
else
  ssh_url="git@$host:$org/$repo.git"
  urls=("$https_url" "$ssh_url")
fi

# Without a terminal, an HTTPS credential prompt or SSH passphrase/host-key
# prompt fails slowly or hangs; fail fast so the other transport gets a turn.
# Ignore the caller's cwd repo config when checking core.sshCommand.
has_ssh_command() {
  if [[ -d "$checkout_path/.git" ]]; then
    git -C "$checkout_path" config --get core.sshCommand >/dev/null 2>&1
  else
    GIT_DIR=/dev/null git config --get core.sshCommand >/dev/null 2>&1
  fi
}

export GIT_TERMINAL_PROMPT=0
if [[ -z "${GIT_SSH_COMMAND:-}" ]] && ! has_ssh_command; then
  export GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15"
fi

report_attempt() {
  printf '  %s:\n' "$1"
  printf '%s\n' "$2" | sed -e '/^[[:space:]]*$/d' -e 's/^/    /'
}

mkdir -p "$(dirname "$checkout_path")"

if [[ ! -d "$checkout_path/.git" ]]; then
  cloned=0
  errors=""
  for url in "${urls[@]}"; do
    if err="$(git clone --quiet --filter=blob:none -- "$url" "$checkout_path" 2>&1)"; then
      cloned=1
      break
    fi
    errors+="$(report_attempt "$url" "$err")"$'\n'
  done
  if (( cloned == 0 )); then
    printf 'error: clone failed over every transport:\n%s' "$errors" >&2
    (cd "$cache_root" && rmdir -p -- "$host/$org" 2>/dev/null) || true
    exit 3
  fi
  clone_state="cloned"
else
  clone_state="existing"
fi

# Read the raw config value: `git remote get-url` expands url.*.insteadOf,
# which would make a working rewritten URL look like a mismatch.
current_origin="$(git -C "$checkout_path" config --get remote.origin.url 2>/dev/null || true)"
if [[ -z "$current_origin" ]]; then
  git -C "$checkout_path" remote add -- origin "${urls[0]}"
elif [[ "$(parse_repo "$current_origin" 2>/dev/null || true)" != "$parsed" ]]; then
  git -C "$checkout_path" remote set-url -- origin "${urls[0]}"
fi

last_fetch_file="$checkout_path/.git/librarian-last-fetch"
now_epoch="$(date +%s)"
needs_update=1

if [[ "$clone_state" == "cloned" ]]; then
  echo "$now_epoch" > "$last_fetch_file"
  needs_update=0
elif [[ -f "$last_fetch_file" && "$force_update" -eq 0 ]]; then
  last_epoch="$(cat "$last_fetch_file" 2>/dev/null || echo 0)"
  if [[ "$last_epoch" =~ ^[0-9]+$ ]]; then
    age=$(( now_epoch - last_epoch ))
    if (( age < update_interval )); then
      needs_update=0
    fi
  fi
fi

# Without --force, a tag that moved upstream (nightly, latest) is rejected and
# fails the whole fetch, so the checkout would never refresh again.
fetch_origin() {
  git -C "$checkout_path" fetch --quiet --prune --prune-tags --force --tags origin 2>&1
}

update_state="skipped"
ff_state="not-attempted"

if (( needs_update == 1 )); then
  origin_url="$(git -C "$checkout_path" config --get remote.origin.url)"
  if fetch_err="$(fetch_origin)"; then
    update_state="fetched"
  else
    if is_ssh_url "$origin_url"; then alt_url="$https_url"; else alt_url="$ssh_url"; fi
    # Probe the alternate URL before changing origin so a failed or interrupted
    # fallback never leaves an unverified URL in .git/config.
    if alt_err="$(git -C "$checkout_path" ls-remote -- "$alt_url" 2>&1 >/dev/null)"; then
      git -C "$checkout_path" remote set-url -- origin "$alt_url"
      if alt_err="$(fetch_origin)"; then
        update_state="fetched"
        echo "note: origin switched to $alt_url ($origin_url failed)" >&2
      else
        git -C "$checkout_path" remote set-url -- origin "$origin_url"
        update_state="failed"
      fi
    else
      update_state="failed"
    fi
    if [[ "$update_state" == "failed" ]]; then
      {
        echo "warning: refresh failed, using the cached checkout as is:"
        report_attempt "$origin_url" "$fetch_err"
        report_attempt "$alt_url" "$alt_err"
      } >&2
    fi
  fi
fi

if [[ "$update_state" == "fetched" ]]; then
  echo "$now_epoch" > "$last_fetch_file"

  branch="$(git -C "$checkout_path" symbolic-ref --short -q HEAD 2>/dev/null || true)"
  upstream="$(git -C "$checkout_path" rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null || true)"
  dirty="$(git -C "$checkout_path" status --porcelain --untracked-files=no)"

  if [[ -n "$branch" && -n "$upstream" && -z "$dirty" ]]; then
    if git -C "$checkout_path" merge --ff-only "$upstream" >/dev/null 2>&1; then
      ff_state="fast-forwarded"
    else
      ff_state="skipped-non-ff"
    fi
  elif [[ -n "$dirty" ]]; then
    ff_state="skipped-dirty"
  else
    ff_state="skipped-no-upstream"
  fi
fi

if (( path_only == 1 )); then
  printf '%s\n' "$checkout_path"
  exit 0
fi

cat <<EOF
repo: $host/$org/$repo
path: $checkout_path
origin: $(git -C "$checkout_path" config --get remote.origin.url)
state: $clone_state
update: $update_state
fast_forward: $ff_state
EOF

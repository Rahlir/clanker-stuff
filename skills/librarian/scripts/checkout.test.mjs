import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "checkout.sh");
const root = mkdtempSync(join(tmpdir(), "librarian-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-C", cwd, ...args], {
    encoding: "utf8",
  });

function createUpstream(name) {
  const bare = join(root, `${name}.git`);
  const work = join(root, `${name}-work`);
  mkdirSync(bare, { recursive: true });
  mkdirSync(work, { recursive: true });
  git(bare, "init", "--bare", "-q");
  git(bare, "config", "uploadpack.allowfilter", "true");
  git(work, "init", "-q");
  writeFileSync(join(work, "file.txt"), "v1\n");
  git(work, "add", "file.txt");
  git(work, "commit", "-q", "-m", "v1");
  git(work, "push", "-q", bare, "HEAD:main");
  git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  return { bare, work, fileUrl: `file://${bare}` };
}

function writeGitConfig(path, rewrites) {
  const lines = [];
  for (const [target, prefix] of rewrites) {
    lines.push(`[url "${target}"]`, `\tinsteadOf = ${prefix}`);
  }
  writeFileSync(path, `${lines.join("\n")}\n`);
}

function runCheckout(args, { cacheRoot, gitConfig, cwd = root, env = {} }) {
  const fullEnv = {
    ...process.env,
    LIBRARIAN_CACHE_ROOT: cacheRoot,
    GIT_CONFIG_GLOBAL: gitConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    ...env,
  };
  delete fullEnv.GIT_SSH_COMMAND;
  if ("GIT_SSH_COMMAND" in env) fullEnv.GIT_SSH_COMMAND = env.GIT_SSH_COMMAND;
  return spawnSync("bash", [script, ...args], { cwd, env: fullEnv, encoding: "utf8" });
}

function parseKv(stdout) {
  return Object.fromEntries(
    stdout
      .trim()
      .split("\n")
      .map((line) => {
        const i = line.indexOf(": ");
        return [line.slice(0, i), line.slice(i + 2)];
      }),
  );
}

test("parses URL forms, deep links, ports, and strips credentials containing @", () => {
  const { fileUrl } = createUpstream("parse");
  const gitConfig = join(root, "parse.gitconfig");
  const cases = [
    {
      input: "owner/repo",
      relPath: "github.com/owner/repo",
      origin: "https://github.com/owner/repo.git",
    },
    {
      input: "https://github.com/octo/demo/tree/main/src?tab=1#L2",
      relPath: "github.com/octo/demo",
      origin: "https://github.com/octo/demo.git",
    },
    {
      input: "https://gitlab.example.com/grp/sub/proj/-/blob/main/README.md",
      relPath: "gitlab.example.com/grp/sub/proj",
      origin: "https://gitlab.example.com/grp/sub/proj.git",
    },
    {
      input: "git@gitlab.example.com:grp/sub/sshproj.git",
      relPath: "gitlab.example.com/grp/sub/sshproj",
      origin: "git@gitlab.example.com:grp/sub/sshproj.git",
    },
    {
      input: "ssh://git@host.example.com:2222/team/app.git",
      relPath: "host.example.com/team/app",
      origin: "ssh://git@host.example.com:2222/team/app.git",
    },
    {
      input: "https://user:p@ss@host.example.com:8443/team/creds",
      relPath: "host.example.com/team/creds",
      origin: "https://host.example.com:8443/team/creds.git",
    },
  ];

  writeGitConfig(
    gitConfig,
    cases.map((c) => [fileUrl, c.origin]),
  );

  for (const c of cases) {
    const cacheRoot = mkdtempSync(join(root, "cache-"));
    const res = runCheckout([c.input], { cacheRoot, gitConfig });
    assert.equal(res.status, 0, `${c.input}: ${res.stderr}`);
    const out = parseKv(res.stdout);
    assert.equal(out.path, join(cacheRoot, c.relPath));
    assert.equal(out.origin, c.origin);
    assert.equal(out.state, "cloned");
    assert.equal(out.update, "skipped");
  }
});

test("rejects path traversal and git option injection", () => {
  const cacheRoot = mkdtempSync(join(root, "cache-sec-"));
  const gitConfig = join(root, "empty.gitconfig");
  writeFileSync(gitConfig, "");

  const badCases = [
    { args: ["git@github.com/../../../..:a/b/c"] },
    { args: ["owner/../repo"] },
    { args: ["owner/repo"], env: { LIBRARIAN_DEFAULT_HOST: "a/../../b" } },
    { args: ["--unknown-flag"] },
    { args: ["--upload-pack=x@host.example.com:o/r"] },
    { args: [" --upload-pack=x@host.example.com:o/r"] },
    { args: ["--", "-u@host.example.com:o/r"] },
    { args: ["-badhost.example.com/o/r"] },
  ];

  for (const { args, env } of badCases) {
    const res = runCheckout(args, { cacheRoot, gitConfig, env });
    assert.notEqual(res.status, 0, `expected failure for ${JSON.stringify(args)}`);
  }
});

test("fresh clone skips second fetch, throttles refreshes, and fast-forwards on --force-update", () => {
  const { work, bare, fileUrl } = createUpstream("lifecycle");
  const cacheRoot = mkdtempSync(join(root, "cache-life-"));
  const gitConfig = join(root, "life.gitconfig");
  writeGitConfig(gitConfig, [[fileUrl, "https://github.com/acme/lib.git"]]);

  const first = runCheckout(["acme/lib"], { cacheRoot, gitConfig });
  assert.equal(first.status, 0, first.stderr);
  const firstOut = parseKv(first.stdout);
  assert.equal(firstOut.state, "cloned");
  assert.equal(firstOut.update, "skipped");
  assert.equal(firstOut.fast_forward, "not-attempted");
  assert.ok(existsSync(join(firstOut.path, ".git/librarian-last-fetch")));
  assert.equal(readFileSync(join(firstOut.path, "file.txt"), "utf8"), "v1\n");

  writeFileSync(join(work, "file.txt"), "v2\n");
  git(work, "commit", "-q", "-am", "v2");
  git(work, "push", "-q", bare, "HEAD:main");

  const throttled = runCheckout(["acme/lib"], { cacheRoot, gitConfig });
  assert.equal(throttled.status, 0, throttled.stderr);
  assert.equal(parseKv(throttled.stdout).update, "skipped");
  assert.equal(readFileSync(join(firstOut.path, "file.txt"), "utf8"), "v1\n");

  const forced = runCheckout(["acme/lib", "--force-update"], { cacheRoot, gitConfig });
  assert.equal(forced.status, 0, forced.stderr);
  const forcedOut = parseKv(forced.stdout);
  assert.equal(forcedOut.state, "existing");
  assert.equal(forcedOut.update, "fetched");
  assert.equal(forcedOut.fast_forward, "fast-forwarded");
  assert.equal(readFileSync(join(firstOut.path, "file.txt"), "utf8"), "v2\n");
});

test("refresh fallback switches origin only after alternate fetch succeeds", () => {
  const { fileUrl } = createUpstream("fallback");
  const missingUrl = `file://${join(root, "does-not-exist.git")}`;
  const cacheRoot = mkdtempSync(join(root, "cache-fb-"));
  const gitConfig = join(root, "fb.gitconfig");
  const httpsOrigin = "https://github.com/acme/fb.git";
  const sshOrigin = "git@github.com:acme/fb.git";

  writeGitConfig(gitConfig, [[fileUrl, httpsOrigin]]);
  const cloned = runCheckout(["acme/fb"], { cacheRoot, gitConfig });
  assert.equal(cloned.status, 0, cloned.stderr);

  // Both transports fail: origin must stay untouched.
  writeGitConfig(gitConfig, [
    [missingUrl, httpsOrigin],
    [missingUrl, sshOrigin],
  ]);
  const bothFail = runCheckout(["acme/fb", "--force-update"], { cacheRoot, gitConfig });
  assert.equal(bothFail.status, 0, bothFail.stderr);
  assert.match(bothFail.stderr, /warning: refresh failed/);
  const bothFailOut = parseKv(bothFail.stdout);
  assert.equal(bothFailOut.update, "failed");
  assert.equal(bothFailOut.origin, httpsOrigin);

  // Alternate SSH transport works: origin switches to SSH.
  writeGitConfig(gitConfig, [
    [missingUrl, httpsOrigin],
    [fileUrl, sshOrigin],
  ]);
  const switched = runCheckout(["acme/fb", "--force-update"], { cacheRoot, gitConfig });
  assert.equal(switched.status, 0, switched.stderr);
  assert.match(switched.stderr, /note: origin switched to/);
  const switchedOut = parseKv(switched.stdout);
  assert.equal(switchedOut.update, "fetched");
  assert.equal(switchedOut.origin, sshOrigin);
});

test("CWD repo core.sshCommand does not suppress default non-interactive GIT_SSH_COMMAND", () => {
  const cacheRoot = mkdtempSync(join(root, "cache-ssh-"));
  const gitConfig = join(root, "ssh.gitconfig");
  writeFileSync(gitConfig, "");

  const cwdRepo = join(root, "cwd-repo");
  mkdirSync(cwdRepo, { recursive: true });
  git(cwdRepo, "init", "-q");
  git(cwdRepo, "config", "core.sshCommand", "echo CWD_SSH_LEAKED >&2; exit 1");

  const fakeBin = join(root, "fake-bin");
  mkdirSync(fakeBin, { recursive: true });
  const sshLog = join(root, "ssh-args.log");
  const fakeSsh = join(fakeBin, "ssh");
  writeFileSync(fakeSsh, `#!/bin/sh\necho "$@" > "${sshLog}"\nexit 1\n`);
  chmodSync(fakeSsh, 0o755);

  const res = runCheckout(["git@invalid.example:acme/repo.git"], {
    cacheRoot,
    gitConfig,
    cwd: cwdRepo,
    env: { PATH: `${fakeBin}:${process.env.PATH}` },
  });
  assert.equal(res.status, 3);
  assert.doesNotMatch(res.stderr, /CWD_SSH_LEAKED/);
  assert.match(readFileSync(sshLog, "utf8"), /-o BatchMode=yes/);
});

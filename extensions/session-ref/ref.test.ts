import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { currentRef } from "./ref.ts";

process.env.TZ = "UTC";

function sessionsRoot(t: { after: (fn: () => void) => void }): string {
  const root = mkdtempSync(join(tmpdir(), "session-ref-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// Writes a session file the way pi names it: <header timestamp>_<id>.jsonl.
function writeSession(root: string, dir: string, id: string, timestamp: string, firstLine?: string): string {
  mkdirSync(join(root, dir), { recursive: true });
  const file = join(root, dir, `${timestamp.replace(/[:.]/g, "-")}_${id}.jsonl`);
  writeFileSync(file, `${firstLine ?? JSON.stringify({ type: "session", version: 3, id, timestamp, cwd: "/x" })}\n{"type":"message"}\n`);
  return file;
}

const self = { id: "0002", timestamp: "2026-11-13T18:50:30.000Z" };
const selfPath = (root: string) => join(root, "--a--", "2026-11-13T18-50-30-000Z_0002.jsonl");

test("a session alone in its minute gets the bare ref, even before it is on disk", async (t) => {
  const root = sessionsRoot(t);
  writeSession(root, "--a--", "0009", "2026-11-13T18:49:59.000Z");
  assert.equal(await currentRef(root, selfPath(root), self), "S261113-1850");
});

test("an earlier same-minute session in another directory pushes the suffix to b", async (t) => {
  const root = sessionsRoot(t);
  writeSession(root, "--b--", "0001", "2026-11-13T18:50:10.000Z");
  assert.equal(await currentRef(root, selfPath(root), self), "S261113-1850b");
});

test("a later same-minute session and the session's own file leave the ref bare", async (t) => {
  const root = sessionsRoot(t);
  const own = writeSession(root, "--a--", self.id, self.timestamp);
  writeSession(root, "--b--", "0003", "2026-11-13T18:50:50.000Z");
  assert.equal(await currentRef(root, own, self), "S261113-1850");
});

test("files without a session header and a missing root are ignored", async (t) => {
  const root = sessionsRoot(t);
  writeSession(root, "--b--", "0001", "2026-11-13T18:50:10.000Z", "not json");
  assert.equal(await currentRef(root, selfPath(root), self), "S261113-1850");
  assert.equal(await currentRef(join(root, "missing"), selfPath(root), self), "S261113-1850");
});

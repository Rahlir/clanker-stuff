import { open, readdir } from "node:fs/promises";
import { join } from "node:path";

import { assignRefs, type RefSession } from "../../lib/session-ref.ts";

export interface Header {
  id: string;
  timestamp: string;
}

const HEADER_BYTES = 16 * 1024;

/**
 * The ref `piss show` resolves to this session once it is on disk. A suffix
 * only depends on sessions created in the same minute, and pi names every
 * session file `<header timestamp>_<id>.jsonl`, so reading the headers of the
 * same-minute files under `root` stands in for `listAll()` at a fraction of
 * its cost. The current session counts even before pi has written its file.
 */
export async function currentRef(root: string, path: string, header: Header): Promise<string> {
  const ms = Date.parse(header.timestamp);
  const self: RefSession = { path, id: header.id, created: header.timestamp };
  if (Number.isNaN(ms)) return assignRefs([self]).get(path)!;
  const prefix = new Date(ms).toISOString().slice(0, 16).replace(/:/g, "-");
  const sessions = [self];
  for (const file of await sameMinuteFiles(root, prefix)) {
    const other = await readHeader(file);
    if (other && other.id !== header.id) sessions.push({ path: file, id: other.id, created: other.timestamp });
  }
  return assignRefs(sessions).get(path)!;
}

// The directories listAll() scans: every directory or symlink directly under root.
async function sameMinuteFiles(root: string, prefix: string): Promise<string[]> {
  const files: string[] = [];
  let dirs;
  try {
    dirs = await readdir(root, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const d of dirs) {
    if (!d.isDirectory() && !d.isSymbolicLink()) continue;
    const dir = join(root, d.name);
    try {
      for (const f of await readdir(dir)) if (f.startsWith(prefix) && f.endsWith(".jsonl")) files.push(join(dir, f));
    } catch {
      // Unreadable directories are skipped, as listAll() skips them.
    }
  }
  return files;
}

async function readHeader(file: string): Promise<Header | null> {
  try {
    const handle = await open(file, "r");
    try {
      const buf = Buffer.alloc(HEADER_BYTES);
      const { bytesRead } = await handle.read(buf, 0, HEADER_BYTES, 0);
      const entry = JSON.parse(buf.toString("utf8", 0, bytesRead).split("\n", 1)[0]);
      return entry?.type === "session" && typeof entry.id === "string" ? { id: entry.id, timestamp: entry.timestamp } : null;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

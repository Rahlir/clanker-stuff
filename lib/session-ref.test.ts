import assert from "node:assert/strict";
import test from "node:test";

import { assignRefs } from "./session-ref.ts";

process.env.TZ = "UTC";

test("refs are stable, minute-based, and suffixed for same-minute sessions", () => {
  const refs = assignRefs([
    { path: "a", id: "9", created: "2026-10-13T10:58:27.475Z" },
    { path: "b", id: "1", created: "2026-10-13T10:58:59.000Z" },
    { path: "c", id: "0", created: "2026-10-13T10:58:59.000Z" },
    { path: "d", id: "5", created: new Date("2026-10-13T10:59:00.000Z") },
  ]);
  assert.deepEqual(Object.fromEntries(refs), {
    a: "S261013-1058",
    c: "S261013-1058b",
    b: "S261013-1058c",
    d: "S261013-1059",
  });
});

test("an unreadable creation time falls back to the id's start", () => {
  const refs = assignRefs([{ path: "a", id: "01a1c59d-7e2f", created: "not a date" }]);
  assert.equal(refs.get("a"), "Sx01a1c59d");
});

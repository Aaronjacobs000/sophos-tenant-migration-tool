// A tenant keeps a device's old records, sometimes thousands of them. The Endpoints page tags a record when a
// newer one with the same hostname and type was seen, because moving the older one moves nothing (0.7.0).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { olderRecords } from "../frontend/js/ui.js";

const NOW = Date.parse("2026-12-21T12:00:00Z");
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const rec = (id, hostname, lastSeenAt, type = "server") => ({ id, hostname, lastSeenAt, type });

test("of the records seen in the last 14 days with one hostname and type, all but the newest are older", () => {
  const out = olderRecords([
    rec("a", "APP01", ago(2)),
    rec("b", "app01", ago(3 * 24 * 60)),
    rec("c", "APP01 ", ago(10 * 24 * 60)),
    rec("d", "APP01", ago(20 * 24 * 60)), // stale: can't be selected anyway
    rec("e", "DB01", ago(5)),
  ], { now: NOW });
  assert.deepEqual([...out.keys()].sort(), ["b", "c"]);
  assert.deepEqual(out.get("b"), { newestSeenAt: ago(2), count: 3 });
});

test("two records seen within the hour, another type, and a lone record are not tagged", () => {
  const out = olderRecords([
    rec("a", "VDI-01", ago(1), "computer"),
    rec("b", "VDI-01", ago(40), "computer"),
    rec("c", "SRV", ago(1), "server"),
    rec("d", "SRV", ago(3 * 24 * 60), "computer"),
    rec("e", "", ago(1)),
    rec("f", "", ago(600)),
    rec("g", "LONE", ago(9 * 24 * 60)),
    rec("h", "NEVER", undefined),
    rec("i", "NEVER", ago(1)),
  ], { now: NOW });
  assert.deepEqual([...out.keys()], []);
});

test("the Endpoints page tags older records and counts the selected ones in the basket", async () => {
  const js = await readFile(new URL("../frontend/js/page-endpoints.js", import.meta.url), "utf8");
  assert.match(js, /state\.older\[side\] = olderRecords\(state\[side\]\);/);
  assert.match(js, /fmtRelative\(ep\.lastSeenAt\) : "never"\}<\/span>\$\{olderTag\}/);
  assert.match(js, /older record\$\{older === 1 \? "" : "s"\}/);
});

test("the device details show the group the API returns, not fields it doesn't have", async () => {
  for (const file of ["page-endpoints.js", "page-search.js"]) {
    const js = await readFile(new URL(`../frontend/js/${file}`, import.meta.url), "utf8");
    assert.match(js, /esc\(ep\.group\?\.name \|\| ep\.groupName \|\| "none"\)/, file);
  }
});

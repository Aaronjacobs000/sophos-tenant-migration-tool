// The Start migration page's Agents and packages check (0.7.0): the protection package the selected devices
// arrive on against the receiving tenant's licenses, and agents old enough to raise an alert after the move.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createFakeSophos, SRC, DST } from "./helpers/fake-sophos.mjs";
import { bootApp } from "./helpers/app.mjs";
import { startHttp } from "./helpers/http.mjs";

const fake = createFakeSophos();
await bootApp(fake);
const { agentReading, packageTier, analyseAgentsAndPackages, checkAgentsAndPackages } = await import("../backend/dist/services/agent-check.js");
const { checksRouter } = await import("../backend/dist/routes/checks.js");

const NOW = new Date("2026-12-21T00:00:00Z");
const core = (version) => [{ code: "coreAgent", version, status: "installed" }, { code: "interceptX", version, status: "installed" }];
const lic = (name, extra = {}) => ({ product: { code: name.toUpperCase().replace(/\W+/g, "-"), name }, type: "term", perpetual: false, endDate: "2027-12-31", quantity: 100, ...extra });
const device = (n, { pkg = "XDR", version = "2026.2.2.1", platform = "windows", updated = "2026-12-01T00:00:00Z", type = "computer" } = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  hostname: `HOST-${n}`,
  type,
  os: { platform, name: platform },
  assignedProducts: core(version),
  lastAgentUpdateAt: updated,
  ...(pkg ? { packages: { protection: { assignedId: pkg, name: pkg, status: "assigned", available: [] } } } : {}),
});

test("agent age: a 2024 agent, a pre-2020 numbering and a year without updates are old; this year's and last year's are not", () => {
  assert.deepEqual([agentReading(device(1, { version: "2024.3.1.2" }), NOW).old, agentReading(device(1, { version: "2024.3.1.2" }), NOW).why], [true, "agent 2024.3.1.2"]);
  assert.equal(agentReading(device(1, { version: "2.20.4" }), NOW).old, true);
  assert.equal(agentReading(device(1, { version: "2025.2.1" }), NOW).old, false);
  assert.equal(agentReading(device(1, { version: "2026.2.2.1" }), NOW).old, false);
  const stale = agentReading(device(1, { version: "2025.2.1", updated: "2023-08-01T00:00:00Z" }), NOW);
  assert.deepEqual([stale.old, stale.why], [true, "not updated since 2023-08-01"]);
  // agentVersion stands in when the record lists no core agent.
  assert.equal(agentReading({ agentVersion: "2024.1.0", os: { platform: "windows" } }, NOW).version, "2024.1.0");
  assert.equal(agentReading({ os: { platform: "linux" } }, NOW).old, false, "nothing to go on is not old");
});

test("agent 2023.2 is flagged on Windows only, as the Sophos migration guide says", () => {
  assert.equal(agentReading(device(1, { version: "2023.2.0.5" }), NOW).windows20232, true);
  assert.equal(agentReading(device(1, { version: "2023.2.0.5", platform: "macOS" }), NOW).windows20232, false);
  assert.equal(agentReading(device(1, { version: "2023.20.1" }), NOW).windows20232, false);
});

test("package tiers map loosely, like license names", () => {
  assert.deepEqual(["MDR", "MDRSensor", "XDR", "EDR", "InterceptXAdvanced"].map(packageTier), ["mdr", "mdr", "xdr", "other", "other"]);
});

test("devices on XDR moving to a tenant licensed for MDR warn, with the license and what to do", () => {
  const a = analyseAgentsAndPackages([device(1), device(2), device(3, { pkg: "MDR" })], [lic("Sophos MDR Complete - User"), lic("Sophos XDR - Server")], NOW);
  assert.deepEqual(a.packages, [{ id: "XDR", name: "XDR", devices: 2 }, { id: "MDR", name: "MDR", devices: 1 }]);
  assert.equal(a.receivingTier, "mdr");
  assert.deepEqual(a.receivingProducts, ["Sophos MDR Complete - User"]);
  assert.deepEqual(a.warnings, [
    "2 selected devices are on the XDR protection package and will arrive on it, but the destination is licensed for MDR (Sophos MDR Complete - User). Sophos counts a device against the license for its package, so once they have checked in, set the package with the job page's Protection package card.",
  ]);
});

test("no package warning when the packages match the license, when the destination has neither tier, or its licenses weren't read", () => {
  assert.deepEqual(analyseAgentsAndPackages([device(1, { pkg: "MDR" })], [lic("Sophos MDR Complete - User")], NOW).warnings, []);
  assert.deepEqual(analyseAgentsAndPackages([device(1)], [lic("Sophos XDR - User")], NOW).warnings, []);
  const plain = analyseAgentsAndPackages([device(1)], [lic("Central Intercept X Advanced")], NOW);
  assert.deepEqual([plain.receivingTier, plain.warnings], [null, []]);
  assert.deepEqual(analyseAgentsAndPackages([device(1)], null, NOW).warnings, []);
  // An expired MDR license does not count.
  assert.deepEqual(analyseAgentsAndPackages([device(1)], [lic("Sophos MDR Complete - User", { endDate: "2026-01-01" }), lic("Sophos XDR - User")], NOW).receivingTier, "xdr");
  const unread = analyseAgentsAndPackages([device(1, { pkg: null })], [lic("Sophos MDR Complete - User")], NOW);
  assert.deepEqual(unread.warnings, ["1 selected device's protection package could not be read."]);
});

test("old agents and agent 2023.2 warn separately, and list the devices", () => {
  const a = analyseAgentsAndPackages([
    device(1, { pkg: "MDR", version: "2024.3.1.2" }),
    device(2, { pkg: "MDR", version: "2.20.4", type: "server" }),
    device(3, { pkg: "MDR", version: "2023.2.0.5" }),
    device(4, { pkg: "MDR" }),
  ], [lic("Sophos MDR Complete - User")], NOW);
  assert.deepEqual(a.oldAgents.map((o) => [o.hostname, o.why]), [["HOST-1", "agent 2024.3.1.2"], ["HOST-2", "agent 2.20.4"]]);
  assert.deepEqual(a.windows20232, ["HOST-3"]);
  assert.equal(a.warnings.length, 2);
  assert.match(a.warnings[0], /^2 selected devices run an old Sophos agent\. Old agents moved in testing, but each raised a "Failed to protect computer" alert about an hour after the move/);
  assert.match(a.warnings[0], /Reinstall a current agent, or expect that alert: it does not mean the move failed\.$/);
  assert.equal(a.warnings[1], "1 selected Windows device runs agent 2023.2, which the Sophos migration guide says can't be moved. Switch it to a fixed term support package first.");
  for (const w of a.warnings) assert.doesNotMatch(w, /[\u2013\u2014]/);
});

test("check: reads the selected devices once each with view=full on the sending tenant and the receiving tenant's licenses, GET only", async () => {
  const ids = Array.from({ length: 150 }, (_, i) => device(i + 1).id);
  fake.reset();
  fake.onGlobal("GET", "/licenses/v1/licenses", (req) => ({
    body: { licenses: req.headers["x-tenant-id"] === DST.tenantId ? [lic("Sophos MDR Complete - User")] : [lic("Sophos XDR - User")] },
  }));
  fake.on(SRC, "GET", "/endpoint/v1/endpoints", (req) => ({
    body: { items: req.query.ids.split(",").filter((id) => !id.endsWith("7")).map((id) => ({ ...device(Number(id.slice(-12))), id })), pages: {} },
  }));
  const res = await checkAgentsAndPackages({ endpointIds: [...ids, ids[0].toUpperCase()], direction: "source-to-dest" });
  const reads = fake.calls.filter((c) => c.kind === "tenant");
  assert.deepEqual(reads.map((c) => [c.tenant, c.path, c.query.ids.split(",").length, c.query.view]), [["src", "/endpoint/v1/endpoints", 100, "full"], ["src", "/endpoint/v1/endpoints", 50, "full"]]);
  const licenses = fake.calls.filter((c) => c.kind === "global");
  assert.deepEqual(licenses.map((c) => c.headers["x-tenant-id"]), [DST.tenantId]);
  assert.deepEqual(res.selected, { total: 150, read: 135, unread: 15 });
  assert.equal(res.receivingTier, "mdr");
  assert.match(res.warnings[0], /^135 selected devices are on the XDR protection package/);
  assert.equal(res.warnings.at(-1), "15 selected devices could not be read, so they are not checked.");
  assert.equal(res.migrationGuideUrl, "https://developer.sophos.com/endpoint-migrations");
  assert.equal(fake.writes().length, 0);
});

test("check: a move back reads the destination's devices and the source's licenses; a license error is said", async () => {
  fake.reset();
  fake.onGlobal("GET", "/licenses/v1/licenses", () => ({ status: 403, body: { error: "Forbidden", message: "no license access" } }));
  fake.on(DST, "GET", "/endpoint/v1/endpoints", (req) => ({ body: { items: req.query.ids.split(",").map((id) => ({ ...device(1), id })), pages: {} } }));
  const http = await startHttp([checksRouter]);
  try {
    const res = await http.post("/api/checks/agents", { endpointIds: [device(1).id], direction: "dest-to-source" });
    assert.equal(res.status, 200);
    assert.deepEqual([res.body.sendingSide, res.body.receivingSide], ["dest", "source"]);
    assert.deepEqual(fake.calls.filter((c) => c.kind === "tenant").map((c) => c.tenant), ["dst"]);
    assert.deepEqual(fake.calls.filter((c) => c.kind === "global").map((c) => c.headers["x-tenant-id"]), [SRC.tenantId]);
    assert.match(res.body.receivingError, /403/);
    assert.match(res.body.warnings[0], /^Could not read the destination licenses, so packages are not compared: /);
  } finally {
    await http.close();
  }
});

test("the Start migration page runs the check and shows its card", async () => {
  const html = await readFile(new URL("../frontend/migrate.html", import.meta.url), "utf8");
  const js = await readFile(new URL("../frontend/js/page-migrate.js", import.meta.url), "utf8");
  assert.match(html, /<section class="panel-card check-card" id="agents-card">/);
  assert.match(js, /loadAgents\(ids, direction\);/);
  assert.match(js, /api\.post\("\/api\/checks\/agents", \{ endpointIds: ids, direction \}\)/);
});

// The protection package on devices that have arrived, set from the job page (0.7.0). A moved device
// arrives on the package the sending tenant had assigned, whatever the receiving tenant is licensed for.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { createFakeSophos, endpointActions, SRC, DST } from "./helpers/fake-sophos.mjs";
import { bootApp, readAudit } from "./helpers/app.mjs";
import { startHttp } from "./helpers/http.mjs";

const fake = createFakeSophos();
const { root } = await bootApp(fake);
const { protectionPackageAction, isPackageId } = await import("../backend/dist/services/arrival-actions.js");
const { setReadBackDelays } = await import("../backend/dist/services/write-check.js");
const { migrateDevicesRouter } = await import("../backend/dist/routes/migrate-devices.js");
setReadBackDelays([0, 0, 0]);
const http = await startHttp([migrateDevicesRouter]);
after(() => http.close());

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const newId = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const recent = new Date(Date.now() - 60e3).toISOString();

/** A job of `n` devices, each checked in on the receiving tenant as newId(i), except those in `waiting`. */
async function seed({ n = 4, waiting = [], direction = "source-to-dest" } = {}) {
  const ids = Array.from({ length: n }, (_, i) => uuid(i + 1));
  await mkdir(path.join(root, "data"), { recursive: true });
  await writeFile(path.join(root, "data", "migration-jobs.json"), JSON.stringify([{
    localJobId: "local-1", jobName: "wave 1", createdAt: new Date().toISOString(), direction,
    sourceMigrationId: "job-1", destMigrationId: "job-1",
    endpointIds: ids,
    endpointHostnames: Object.fromEntries(ids.map((id, i) => [id, `HOST-${i + 1}`])),
    checkIns: Object.fromEntries(ids.map((id, i) => [id, waiting.includes(i + 1)
      ? { state: "waiting", newId: newId(i + 1) }
      : { state: "checked-in", newId: newId(i + 1), checkedInAt: recent }])),
    status: "in-progress", sourceSnapshot: null, destSnapshot: null,
  }], null, 2));
  return ids;
}

const XDR_SLOT = () => ({ assignedId: "XDR", name: "XDR", status: "assigned", available: [{ id: "MDR", name: "MDR" }, { id: "MDRSensor", name: "MDR Sensor" }] });
const MDR_SLOT = () => ({ assignedId: "MDR", name: "MDR", status: "assigned", available: [{ id: "XDR", name: "XDR" }] });

/** Receiving-tenant records for devices 1..n, on XDR unless `mdr` lists them; `servers` lists servers, `bare` those with no other package. */
function records(n, { mdr = [], servers = [], bare = [] } = {}) {
  return Array.from({ length: n }, (_, i) => {
    const k = i + 1;
    const slot = mdr.includes(k) ? MDR_SLOT() : XDR_SLOT();
    if (bare.includes(k)) slot.available = [];
    return { id: newId(k), hostname: `HOST-${k}`, type: servers.includes(k) ? "server" : "computer", packages: { protection: slot } };
  });
}

const patches = () => fake.writes().filter((w) => w.path === "/endpoint/v1/settings/assigned-software/packages");
const by = (res, n) => res.rows.find((r) => r.endpointId === uuid(n));

test("preview without a package: each arrived device's package and the choices, read with view=full; nothing is written", async () => {
  await seed({ n: 4, waiting: [4] });
  endpointActions(fake, DST, records(4, { mdr: [3], servers: [2] }));
  fake.reset();
  const auditBefore = (await readAudit(root)).length;
  const res = await protectionPackageAction("local-1", { dryRun: true, packageId: null });
  assert.deepEqual(fake.writes(), []);
  assert.equal((await readAudit(root)).length, auditBefore);
  const reads = fake.calls.filter((c) => c.kind === "tenant" && c.path === "/endpoint/v1/endpoints");
  assert.ok(reads.length > 0 && reads.every((c) => c.tenant === "dst" && c.query.view === "full"), "the package is only on the full view");
  assert.equal(res.packageId, null);
  assert.deepEqual(res.rows.map((r) => [r.status, r.before, r.type]), [["current", "XDR", "computer"], ["current", "XDR", "server"], ["current", "MDR", "computer"], ["not-arrived", null, null]]);
  assert.deepEqual(res.options.map((o) => [o.id, o.name, o.available, o.current]), [["MDR", "MDR", 2, 1], ["MDRSensor", "MDR Sensor", 2, 0], ["XDR", "XDR", 1, 2]]);
  assert.equal(res.counts.current, 3);
});

test("preview with a package: available ones will change; one on it already, one that can't take it and one not arrived are left", async () => {
  await seed({ n: 4, waiting: [4] });
  endpointActions(fake, DST, records(4, { mdr: [2], bare: [3] }));
  fake.reset();
  const res = await protectionPackageAction("local-1", { dryRun: true, packageId: "MDR" });
  assert.deepEqual(fake.writes(), []);
  assert.equal(by(res, 1).status, "will-change");
  assert.deepEqual([by(res, 2).status, by(res, 2).message], ["already-set", "already on it, so nothing is sent"]);
  assert.deepEqual([by(res, 3).status, by(res, 3).message], ["not-available", "Sophos lists no other package for it"]);
  assert.equal(by(res, 4).status, "not-arrived");
  assert.deepEqual(res.notes, []);

  endpointActions(fake, DST, records(4, { mdr: [1, 2, 3] }));
  const onIt = await protectionPackageAction("local-1", { dryRun: true, packageId: "MDR" });
  assert.deepEqual([onIt.counts["already-set"], onIt.notes], [3, []], "all on it already: no note");

  endpointActions(fake, DST, records(4, { mdr: [2], bare: [3] }));
  const none = await protectionPackageAction("local-1", { dryRun: true, packageId: "EDR" });
  assert.deepEqual([by(none, 1).status, by(none, 1).message], ["not-available", "it can move to MDR, MDRSensor only"]);
  assert.deepEqual(none.notes, ["No arrived device lists EDR as a package it can move to, so nothing would be sent."]);
});

test("apply: computers and servers go in their own sections, 1000 a section, read back and audited", async () => {
  const n = 1003;
  await seed({ n });
  const ctl = endpointActions(fake, DST, records(n, { servers: [1002, 1003] }));
  fake.reset();
  const auditBefore = (await readAudit(root)).length;
  const res = await protectionPackageAction("local-1", { dryRun: false, packageId: "MDR" });
  assert.deepEqual(patches().map((w) => [w.tenant, w.method, Object.keys(w.body), Object.values(w.body)[0].ids.length, Object.values(w.body)[0].protectionAssignedId]), [
    ["dst", "PATCH", ["computer"], 1000, "MDR"],
    ["dst", "PATCH", ["computer"], 1, "MDR"],
    ["dst", "PATCH", ["server"], 2, "MDR"],
  ]);
  assert.equal(res.counts.changed, n);
  assert.ok(res.rows.every((r) => r.before === "XDR" && r.after === "MDR"));
  assert.equal(ctl.records.get(newId(1002)).packages.protection.assignedId, "MDR");
  const entries = (await readAudit(root)).slice(auditBefore);
  assert.deepEqual(entries.map((e) => [e.side, e.tenantId, e.action, e.resource, e.ok, e.detail.type, e.detail.protectionAssignedId]), [
    ["dest", DST.tenantId, "update", "endpoint-protection-package", true, "computer", "MDR"],
    ["dest", DST.tenantId, "update", "endpoint-protection-package", true, "computer", "MDR"],
    ["dest", DST.tenantId, "update", "endpoint-protection-package", true, "server", "MDR"],
  ]);
});

test("apply: a device Sophos refuses fails with its code, and one it lists as updated that never changes is requested", async () => {
  await seed({ n: 3 });
  const ctl = endpointActions(fake, DST, records(3));
  ctl.refuse.set(newId(2), "INVALID_PACKAGE_ID");
  ctl.neverApply.add(newId(3));
  fake.reset();
  const res = await protectionPackageAction("local-1", { dryRun: false, packageId: "MDR" });
  assert.equal(patches().length, 1);
  assert.equal(by(res, 1).status, "changed");
  assert.deepEqual([by(res, 2).status, by(res, 2).message], ["failed", "INVALID_PACKAGE_ID"]);
  assert.equal(by(res, 3).status, "requested");
  assert.match(by(res, 3).message, /^Sophos accepted it, but its package still reads XDR\. Sophos can take a while to show a change/);
  const entry = (await readAudit(root)).at(-1);
  assert.deepEqual([entry.ok, entry.error], [false, "1 device(s) refused"]);
});

test("apply: an unclear answer is sent once, and the read-back decides", async () => {
  await seed({ n: 1 });
  const ctl = endpointActions(fake, DST, records(1));
  ctl.answer = { apply: true, response: { status: 500, body: { error: "InternalError" } } };
  fake.reset();
  const done = await protectionPackageAction("local-1", { dryRun: false, packageId: "MDR" });
  assert.equal(patches().length, 1, "sent once");
  assert.equal(done.rows[0].status, "changed");
  assert.match(done.rows[0].message, /^Sophos answered 500, but a read-back found the package on the device's record, so the change was made$/);

  await seed({ n: 1 });
  const ctl2 = endpointActions(fake, DST, records(1));
  ctl2.answer = { status: 502, body: { error: "BadGateway" } };
  fake.reset();
  const missed = await protectionPackageAction("local-1", { dryRun: false, packageId: "MDR" });
  assert.equal(patches().length, 1, "sent once");
  assert.equal(missed.rows[0].status, "failed");
  assert.match(missed.rows[0].message, /, and its package still reads XDR\. Sophos can take a while to show a change, so this does not prove it failed\. Preview again in a minute: setting the same package again is safe\.$/);
});

test("a move back sets the package on the source tenant, which received the devices", async () => {
  await seed({ n: 1, direction: "dest-to-source" });
  endpointActions(fake, DST, []);
  const ctl = endpointActions(fake, SRC, records(1));
  fake.reset();
  const res = await protectionPackageAction("local-1", { dryRun: false, packageId: "MDR" });
  assert.equal(res.receivingSide, "source");
  assert.deepEqual(patches().map((w) => w.tenant), ["src"]);
  assert.equal(ctl.records.get(newId(1)).packages.protection.assignedId, "MDR");
});

test("package IDs: All and None are never taken, since None removes protection", () => {
  for (const ok of ["MDR", "XDR", "MDRSensor", "InterceptX.Advanced_1"]) assert.equal(isPackageId(ok), true, ok);
  for (const bad of ["All", "None", "none", "ALL", "", " MDR", "MDR XDR", "a/b", 5, null, undefined, "x".repeat(65)]) assert.equal(isPackageId(bad), false, String(bad));
});

test("the route needs JSON with dryRun, a package for a run, and answers 404 for a job that isn't there", async () => {
  await seed({ n: 1 });
  endpointActions(fake, DST, records(1));
  fake.reset();
  const P = "/api/migrate/devices/jobs/local-1/protection-package";
  assert.equal((await http.form(P, "dryRun=false&packageId=MDR")).status, 415);
  assert.equal((await http.text(P, '{"dryRun":false,"packageId":"MDR"}')).status, 415);
  assert.equal((await http.bare(P)).status, 415);
  for (const body of [{}, { packageId: "MDR" }, { dryRun: "false", packageId: "MDR" }, { dryRun: false }, { dryRun: false, packageId: null }, { dryRun: false, packageId: "None" }, { dryRun: true, packageId: "All" }, { dryRun: true, packageId: 7 }, { dryRun: true, packageId: "" }]) {
    assert.equal((await http.post(P, body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual(fake.writes(), []);
  assert.equal((await http.post("/api/migrate/devices/jobs/nope/protection-package", { dryRun: true })).status, 404);

  const preview = await http.post(P, { dryRun: true });
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body.options.map((o) => o.id), ["MDR", "MDRSensor", "XDR"]);
  const run = await http.post(P, { dryRun: false, packageId: "MDR" });
  assert.equal(run.status, 200);
  assert.equal(run.body.counts.changed, 1);
});

test("the job page offers only packages a device can take, and sends the previewed one", async () => {
  const { readFile } = await import("node:fs/promises");
  const js = await readFile(new URL("../frontend/js/page-migrate-job-detail.js", import.meta.url), "utf8");
  assert.match(js, /\/protection-package`, \{ dryRun, packageId \}\)/);
  assert.match(js, /const packageId = dryRun \? shownPackage\(\) : state\.packageShown\?\.packageId;/);
  assert.match(js, /\$\{o\.available \? "" : " disabled"\}/);
  const html = await readFile(new URL("../frontend/migrate-job-detail.html", import.meta.url), "utf8");
  assert.match(html, /<button id="package-preview" class="btn btn-small" data-action="package-preview">Preview<\/button>/);
});

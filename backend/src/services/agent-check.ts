/**
 * Agents and protection packages: a pre-flight for a device move. Read only.
 *
 * Reads the selected devices on the sending tenant with view=full (100 IDs a
 * call) and the receiving tenant's licenses. Every finding warns and never
 * blocks:
 *   - Protection package. A moved device arrives on the package the sending
 *     tenant assigned, whatever the receiving tenant is licensed for, and
 *     Sophos counts it against the license for that package (seen live on
 *     21/12/2026: devices from a tenant with XDR only arrived on XDR in a
 *     tenant licensed for MDR, and counted against an XDR trial there). The
 *     job page's Protection package card sets it once they have arrived.
 *   - Old agents. Devices on 2024 agents that had not updated for over a year
 *     moved, but each raised a "Failed to protect computer" alert
 *     (Event::Endpoint::NotProtected) an hour after the move while health
 *     stayed good, and a 2021 agent arrived with health unknown (21/12/2026).
 *   - Windows agent 2023.2, which the Sophos migration guide says can't move.
 */

import { requireContext } from "../state.js";
import { getEndpointsByIds } from "../sophos/api/endpoints.js";
import { listLicenses, type SophosLicense } from "../sophos/api/licenses.js";
import { protectionPackage, type PackageRecord } from "../sophos/api/software-packages.js";
import type { TenantLabel } from "../sophos/tenant-context.js";
import type { SophosEndpoint } from "../sophos/types/sophos.js";
import { uniqueDeviceIds, type MigrationDirection } from "./device-migrator.js";
import { summariseLicense } from "./license-check.js";

/** The Sophos guide to the migration API, which says Windows agents on 2023.2 can't move. */
export const MIGRATION_GUIDE_URL = "https://developer.sophos.com/endpoint-migrations";

const DAY_MS = 24 * 60 * 60 * 1000;
/** An agent that has not updated for longer than this counts as old. */
export const OLD_AGENT_DAYS = 365;

type FullRecord = SophosEndpoint & PackageRecord & { agentVersion?: string; lastAgentUpdateAt?: string };

export interface AgentReading {
  /** The core agent's version, or the record's agentVersion. */
  version: string | null;
  lastAgentUpdateAt: string | null;
  old: boolean;
  /** A Windows agent on 2023.2, which can't be moved. */
  windows20232: boolean;
  /** Why it counts as old. */
  why?: string;
}

/**
 * Old: a core agent from two or more years before `now` (2024 or earlier in
 * 2026), one from before Sophos numbered agents by year (2.20, say), or one
 * that last updated more than OLD_AGENT_DAYS ago.
 */
export function agentReading(ep: Pick<FullRecord, "assignedProducts" | "agentVersion" | "lastAgentUpdateAt" | "os">, now: Date = new Date()): AgentReading {
  const core = ep.assignedProducts?.find((p) => p.code === "coreAgent")?.version;
  const version = core || ep.agentVersion || null;
  const major = version ? Number.parseInt(version.split(".")[0]!, 10) : Number.NaN;
  const updatedAt = ep.lastAgentUpdateAt ?? null;
  const updated = Date.parse(updatedAt ?? "");
  const why: string[] = [];
  if (Number.isFinite(major) && (major < 2000 || major <= now.getUTCFullYear() - 2)) why.push(`agent ${version}`);
  if (Number.isFinite(updated) && now.getTime() - updated > OLD_AGENT_DAYS * DAY_MS) why.push(`not updated since ${updatedAt!.slice(0, 10)}`);
  const windows20232 = /^windows/i.test(ep.os?.platform ?? "") && /^2023\.2(\.|$)/.test(version ?? "");
  return { version, lastAgentUpdateAt: updatedAt, old: why.length > 0, windows20232, ...(why.length ? { why: why.join(", ") } : {}) };
}

export type PackageTier = "mdr" | "xdr" | "other";

/** A package ID's tier, loosely, as license names map to features. */
export function packageTier(id: string): PackageTier {
  if (/mdr|mtr/i.test(id)) return "mdr";
  if (/xdr/i.test(id)) return "xdr";
  return "other";
}

export interface OldAgent {
  hostname: string;
  version: string | null;
  lastAgentUpdateAt: string | null;
  why: string;
}

export interface AgentPackageAnalysis {
  /** The protection packages the selected devices are on, so arrive on; id null for devices whose record shows none. */
  packages: Array<{ id: string | null; name: string | null; devices: number }>;
  /** The highest tier the receiving tenant is licensed for, from its live licenses; null when neither MDR nor XDR. */
  receivingTier: Exclude<PackageTier, "other"> | null;
  /** The receiving tenant's live licenses of that tier. */
  receivingProducts: string[];
  oldAgents: OldAgent[];
  windows20232: string[];
  warnings: string[];
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const TIER_LABEL = { mdr: "MDR", xdr: "XDR" } as const;

/** Pure analysis over the selected devices' records and the receiving tenant's licenses. */
export function analyseAgentsAndPackages(
  records: SophosEndpoint[],
  receivingLicenses: SophosLicense[] | null,
  now: Date = new Date(),
): AgentPackageAnalysis {
  const warnings: string[] = [];

  const byPackage = new Map<string | null, { id: string | null; name: string | null; devices: number }>();
  for (const ep of records as FullRecord[]) {
    const slot = protectionPackage(ep);
    const id = slot?.assignedId ?? null;
    const entry = byPackage.get(id) ?? { id, name: slot?.name ?? null, devices: 0 };
    entry.devices++;
    byPackage.set(id, entry);
  }
  const packages = [...byPackage.values()].sort((a, b) => b.devices - a.devices);

  let receivingTier: AgentPackageAnalysis["receivingTier"] = null;
  let receivingProducts: string[] = [];
  if (receivingLicenses) {
    const live = receivingLicenses.map((l) => summariseLicense(l, now)).filter((l) => !l.expired);
    for (const tier of ["mdr", "xdr"] as const) {
      const names = [...new Set(live.filter((l) => l.families.includes(tier)).map((l) => l.name))];
      if (names.length) {
        receivingTier = tier;
        receivingProducts = names;
        break;
      }
    }
  }
  if (receivingTier) {
    const off = packages.filter((p) => p.id && packageTier(p.id) !== receivingTier);
    const n = off.reduce((sum, p) => sum + p.devices, 0);
    if (n) {
      const ids = off.map((p) => p.name || p.id).join(", ");
      warnings.push(
        `${n} selected ${plural(n, "device is", "devices are")} on the ${ids} protection package and will arrive on it, but the destination is licensed for ` +
          `${TIER_LABEL[receivingTier]} (${receivingProducts.join(", ")}). Sophos counts a device against the license for its package, so once ${plural(n, "it has", "they have")} ` +
          "checked in, set the package with the job page's Protection package card.",
      );
    }
  }
  const unknown = byPackage.get(null)?.devices ?? 0;
  if (unknown) warnings.push(`${unknown} selected ${plural(unknown, "device's", "devices'")} protection package could not be read.`);

  const oldAgents: OldAgent[] = [];
  const windows20232: string[] = [];
  for (const ep of records as FullRecord[]) {
    const a = agentReading(ep, now);
    if (a.windows20232) windows20232.push(ep.hostname);
    else if (a.old) oldAgents.push({ hostname: ep.hostname, version: a.version, lastAgentUpdateAt: a.lastAgentUpdateAt, why: a.why! });
  }
  if (oldAgents.length) {
    const n = oldAgents.length;
    warnings.push(
      `${n} selected ${plural(n, "device runs", "devices run")} an old Sophos agent. Old agents moved in testing, but each raised a "Failed to protect computer" alert ` +
        "about an hour after the move while its health stayed good, and the oldest arrived with health unknown. Reinstall a current agent, or expect that alert: it does not mean the move failed.",
    );
  }
  if (windows20232.length) {
    const n = windows20232.length;
    warnings.push(`${n} selected Windows ${plural(n, "device runs", "devices run")} agent 2023.2, which the Sophos migration guide says can't be moved. Switch ${plural(n, "it", "them")} to a fixed term support package first.`);
  }

  return { packages, receivingTier, receivingProducts, oldAgents, windows20232, warnings };
}

export interface AgentPackageCheckResult extends AgentPackageAnalysis {
  direction: MigrationDirection;
  checkedAt: string;
  sendingSide: TenantLabel;
  receivingSide: TenantLabel;
  selected: { total: number; read: number; unread: number };
  /** Where Sophos says agent 2023.2 can't move. */
  migrationGuideUrl: string;
  receivingError?: string;
}

export async function checkAgentsAndPackages(req: { endpointIds: string[]; direction: MigrationDirection }): Promise<AgentPackageCheckResult> {
  const sendingSide: TenantLabel = req.direction === "dest-to-source" ? "dest" : "source";
  const receivingSide: TenantLabel = sendingSide === "source" ? "dest" : "source";
  const from = requireContext(sendingSide);
  const to = requireContext(receivingSide);
  const ids = uniqueDeviceIds(req.endpointIds);

  const [read, licenses] = await Promise.all([
    ids.length ? getEndpointsByIds(from.client, from.tenantId, ids, { view: "full" }) : Promise.resolve({ records: [], failed: [] }),
    listLicenses(to.client, to.tenantId).then(
      (value) => ({ value, error: undefined as string | undefined }),
      (err: unknown) => ({ value: null, error: err instanceof Error ? err.message : String(err) }),
    ),
  ]);
  const wanted = new Set(ids.map((id) => id.toLowerCase()));
  const records = read.records.filter((ep) => wanted.delete(ep.id.toLowerCase()));

  const analysis = analyseAgentsAndPackages(records, licenses.value);
  if (licenses.error) analysis.warnings.unshift(`Could not read the destination licenses, so packages are not compared: ${licenses.error}`);
  if (wanted.size) {
    analysis.warnings.push(`${wanted.size} selected ${plural(wanted.size, "device", "devices")} could not be read, so ${plural(wanted.size, "it is", "they are")} not checked.`);
  }

  return {
    ...analysis,
    direction: req.direction,
    checkedAt: new Date().toISOString(),
    sendingSide,
    receivingSide,
    selected: { total: ids.length, read: records.length, unread: wanted.size },
    migrationGuideUrl: MIGRATION_GUIDE_URL,
    ...(licenses.error ? { receivingError: licenses.error } : {}),
  };
}

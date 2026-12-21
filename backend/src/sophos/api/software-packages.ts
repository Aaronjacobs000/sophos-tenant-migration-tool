/**
 * Protection packages (endpoint v1, the "Assigned Software Packages" API guide).
 *
 *   PATCH /endpoint/v1/settings/assigned-software/packages
 *     { computer: { ids, protectionAssignedId }, server: { ids, protectionAssignedId } }
 *
 * Either section can be sent alone, each with 1 to 1000 IDs. Sophos answers
 * 200 with `updated` (the IDs it changed) and `errors` ({ id, code }, left out
 * when there are none). Package IDs are case sensitive; "All" and "None" are
 * special values (the highest licensed package, and no package at all).
 *
 * A device's package is on its record with view=full:
 *   packages.protection { assignedId, name, status, available: [{ id, name }] }
 * `available` lists the packages it can move to, not the one it has (measured
 * 21/12/2026: a device on XDR listed MDR and MDR Sensor). The same block is
 * also under deviceSoftware.
 */

import type { SophosClient } from "../client/sophos-client.js";

/** Most IDs in one section of the request ("1-1000 items"). */
export const MAX_IDS_PER_PACKAGE_SECTION = 1000;

export interface PackageChoice {
  id?: string;
  name?: string;
}

/** One category of a device's packages, as its record shows it. */
export interface PackageSlot {
  assignedId?: string;
  name?: string;
  /** assigned, unassigned, unlicensed, unsupported or upgradable. */
  status?: string;
  available?: PackageChoice[];
}

/** The parts of a full endpoint record that hold its packages. */
export interface PackageRecord {
  packages?: { protection?: PackageSlot | null } | null;
  deviceSoftware?: { protection?: PackageSlot | null } | null;
}

/** The device's protection package block, or null when its record has none (a view other than full). */
export function protectionPackage(record: PackageRecord): PackageSlot | null {
  return record.packages?.protection ?? record.deviceSoftware?.protection ?? null;
}

/** The IDs of the packages a device can move to. */
export function availablePackageIds(slot: PackageSlot | null): string[] {
  return (slot?.available ?? []).map((a) => a?.id).filter((id): id is string => typeof id === "string" && id.length > 0);
}

export interface PackageSection {
  ids: string[];
  protectionAssignedId: string;
}

export interface PackageUpdateBody {
  computer?: PackageSection;
  server?: PackageSection;
}

export interface PackageUpdateResponse {
  updated?: string[];
  errors?: Array<{ id: string; code?: string }>;
}

export async function updateAssignedPackages(client: SophosClient, tenantId: string, body: PackageUpdateBody): Promise<PackageUpdateResponse> {
  return client.tenantRequest<PackageUpdateResponse>(tenantId, "/endpoint/v1/settings/assigned-software/packages", { method: "PATCH", body });
}

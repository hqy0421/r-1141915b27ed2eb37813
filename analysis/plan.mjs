import { preparationSet, coverageReport, ownership } from "../catalog/coverage.mjs";

export function byteBudget(value) {
  if (value === null || value === undefined || value === "") return null;
  const bytes = Number(value);
  if (!Number.isSafeInteger(bytes) || bytes < 0) {
    throw new Error("流量预算必须是非负的整数字节");
  }
  return bytes;
}

export function makePlan(manifest, inventory, profile, limit) {
  const budget = byteBudget(limit);
  const owners = ownership(manifest);
  let networkBytes = 0;
  let copyBytes = 0;
  let residentBytes = 0;
  const items = preparationSet(manifest, profile).map(asset => {
    const assignment = inventory.sourceFor(manifest.id, asset);
    if (assignment.source === "network") networkBytes += asset.bytes;
    if (assignment.source === "copy") copyBytes += asset.bytes;
    if (assignment.source === "resident") residentBytes += asset.bytes;
    return {
      asset,
      ...assignment,
      chapters: owners.get(asset.id),
      cumulativeNetwork: networkBytes
    };
  });
  return {
    edition: manifest.id,
    profile,
    budget,
    allowed: budget === null || networkBytes <= budget,
    deficit: budget === null ? 0 : Math.max(0, networkBytes - budget),
    networkBytes,
    copyBytes,
    residentBytes,
    writeBytes: networkBytes + copyBytes,
    items
  };
}

export function openDecision(record, inventory) {
  if (!record) return { open: false, reason: "unknown", missing: [] };
  const { manifest, prepared } = record;
  const urls = inventory.usableUrls(manifest.id, manifest);
  const coverage = coverageReport(manifest, urls);
  const missing = coverage.basic.missing;
  if (!prepared) {
    return { open: false, reason: "unprepared", missing, coverage };
  }
  if (missing.length) {
    return { open: false, reason: "incomplete", missing, coverage };
  }
  return {
    open: true,
    reason: "ready",
    profile: coverage.illustrated.ready ? "illustrated" : "basic",
    path: "/open/" + manifest.id + "/",
    missing,
    coverage
  };
}

export function planBalance(plan, receipts) {
  const byAsset = new Map(receipts.map(row => [row.asset, row]));
  return plan.items.map(item => {
    const receipt = byAsset.get(item.asset.id);
    const forecast = item.source === "network" ? item.asset.bytes : 0;
    return {
      asset: item.asset.id,
      expectedSource: item.source,
      actualSource: receipt?.source ?? "unattempted",
      forecast,
      actual: receipt?.networkBytes ?? 0,
      difference: receipt ? receipt.networkBytes - forecast : null
    };
  });
}

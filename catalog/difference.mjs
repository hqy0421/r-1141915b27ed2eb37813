import { ownership } from "./coverage.mjs";

function classify(previous, current) {
  if (!previous) return "introduced";
  if (!current) return "retired";
  if (previous.url === current.url) return "unchanged";
  if (previous.digest === current.digest) return "relocated";
  return "revised";
}

export function releaseDifference(before, after) {
  const oldAssets = new Map(before.assets.map(row => [row.id, row]));
  const newAssets = new Map(after.assets.map(row => [row.id, row]));
  const ownersBefore = ownership(before);
  const ownersAfter = ownership(after);
  const ids = new Set([...oldAssets.keys(), ...newAssets.keys()]);
  const rows = [];
  for (const id of ids) {
    const previous = oldAssets.get(id);
    const current = newAssets.get(id);
    const status = classify(previous, current);
    const oldBytes = previous?.bytes ?? 0;
    const newBytes = current?.bytes ?? 0;
    rows.push({
      id,
      label: current?.label ?? previous.label,
      kind: current?.kind ?? previous.kind,
      before: previous?.url ?? null,
      after: current?.url ?? null,
      status,
      oldBytes,
      newBytes,
      deltaBytes: newBytes - oldBytes,
      oldOwners: ownersBefore.get(id) ?? [],
      newOwners: ownersAfter.get(id) ?? []
    });
  }
  return rows.sort((left, right) =>
    right.newBytes - left.newBytes || left.id.localeCompare(right.id)
  );
}

export function summarizeDifference(rows) {
  let before = 0;
  let after = 0;
  let stable = 0;
  const groups = new Map();
  for (const row of rows) {
    before += row.oldBytes;
    after += row.newBytes;
    if (row.status === "unchanged") stable += row.newBytes;
    const group = groups.get(row.status) ?? {
      status: row.status,
      files: 0,
      before: 0,
      after: 0
    };
    group.files++;
    group.before += row.oldBytes;
    group.after += row.newBytes;
    groups.set(row.status, group);
  }
  return {
    before,
    after,
    delta: after - before,
    stable,
    groups: [...groups.values()]
  };
}

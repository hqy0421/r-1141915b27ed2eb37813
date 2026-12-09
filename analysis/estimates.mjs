const measuredSources = ["resident", "copy", "network"];
const maxSamples = 12;

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function stageEvidence(history) {
  const rows = new Map(measuredSources.map(source => [source, []]));
  const ordered = [...history].sort((a, b) => b.started - a.started);
  for (const run of ordered) {
    for (const receipt of [...run.receipts].reverse()) {
      const group = rows.get(receipt.source);
      if (!group || group.length >= maxSamples || !receipt.ok) continue;
      if (!Number.isFinite(receipt.duration) || receipt.duration < 0 || receipt.bytes <= 0) continue;
      group.push({
        edition: run.edition,
        at: run.started + receipt.offset,
        bytes: receipt.bytes,
        ms: receipt.duration,
        id: receipt.asset
      });
    }
  }
  return Object.fromEntries(rows);
}

export function estimatePlanTime(plan, evidence) {
  const bySource = new Map();
  let measuredMs = 0;
  let estimatedItems = 0;
  for (const item of plan.items) {
    const samples = evidence[item.source] ?? [];
    const assetSamples = samples.filter(sample => sample.id === item.asset.id && sample.bytes === item.asset.bytes);
    const time = assetSamples.length
      ? median(assetSamples.map(sample => sample.ms))
      : median(samples.map(sample => item.source === "resident"
        ? sample.ms : sample.ms * item.asset.bytes / sample.bytes));
    const stage = bySource.get(item.source) ?? { source: item.source, items: 0, measured: 0, ms: 0 };
    stage.items++;
    if (time !== null) {
      stage.measured++;
      stage.ms += time;
      measuredMs += time;
      estimatedItems++;
    }
    bySource.set(item.source, stage);
  }
  return {
    measuredMs,
    estimatedItems,
    unmeasuredItems: plan.items.length - estimatedItems,
    bySource: [...bySource.values()]
  };
}

export function backupImpact(occupancy, editions) {
  const ready = new Set(editions.filter(row => row.decision.open).map(row => row.manifest.id));
  return occupancy.map(row => {
    const readyAfter = new Set(ready);
    readyAfter.delete(row.edition);
    return {
      edition: row.edition,
      released: row.totalBytes,
      unique: row.uniqueBytes,
      readyAfter: [...readyAfter],
      losesOffline: ready.has(row.edition)
    };
  });
}

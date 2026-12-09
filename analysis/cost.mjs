export function costSummary(receipts) {
  const total = {
    attempts: 0,
    completed: 0,
    failed: 0,
    networkBytes: 0,
    copyBytes: 0,
    residentBytes: 0,
    writeBytes: 0,
    networkMs: 0,
    elapsedMs: 0
  };
  for (const row of receipts) {
    total.attempts++;
    total.networkBytes += row.networkBytes;
    total.elapsedMs += row.duration;
    if (row.source === "network") total.networkMs += row.duration;
    if (!row.ok) {
      total.failed++;
      continue;
    }
    total.completed++;
    if (row.source === "resident") total.residentBytes += row.bytes;
    if (row.source === "copy") total.copyBytes += row.bytes;
    if (row.source !== "resident") total.writeBytes += row.bytes;
  }
  return total;
}

export function costByKind(receipts) {
  const kinds = new Map();
  for (const row of receipts) {
    const group = kinds.get(row.kind) ?? [];
    group.push(row);
    kinds.set(row.kind, group);
  }
  return [...kinds.entries()]
    .map(([kind, group]) => ({ kind, ...costSummary(group) }))
    .sort((a, b) => b.networkBytes - a.networkBytes || a.kind.localeCompare(b.kind));
}

export function runOverview(runs) {
  const byEdition = new Map();
  const visits = new Map();
  for (const run of [...runs].sort((a, b) => a.started - b.started)) {
    const group = byEdition.get(run.edition) ?? {
      edition: run.edition,
      runs: 0,
      completed: 0,
      refused: 0,
      lastResult: null,
      networkBytes: 0,
      copyBytes: 0,
      residentBytes: 0
    };
    group.runs++;
    if (run.status === "complete") group.completed++;
    if (run.status === "budget") group.refused++;
    group.lastResult = run.status;
    const summary = costSummary(run.receipts);
    group.networkBytes += summary.networkBytes;
    group.copyBytes += summary.copyBytes;
    group.residentBytes += summary.residentBytes;
    byEdition.set(run.edition, group);
    for (const receipt of run.receipts) {
      if (receipt.source !== "network" || !receipt.ok) continue;
      const visitsForUrl = visits.get(receipt.url) ?? [];
      visitsForUrl.push({
        run: run.id,
        edition: run.edition,
        bytes: receipt.networkBytes,
        at: run.started + receipt.offset
      });
      visits.set(receipt.url, visitsForUrl);
    }
  }
  const repeated = [];
  for (const [url, downloads] of visits) {
    if (downloads.length < 2) continue;
    repeated.push({
      url,
      downloads,
      extraBytes: downloads.slice(1).reduce((sum, row) => sum + row.bytes, 0)
    });
  }
  repeated.sort((a, b) => b.extraBytes - a.extraBytes);
  return { editions: [...byEdition.values()], repeated };
}

export function receiptTimeline(run) {
  if (!run.receipts.length) return [];
  const finish = Math.max(...run.receipts.map(row => row.offset + row.duration), 1);
  return run.receipts.map(row => ({
    asset: row.asset,
    source: row.source,
    ok: row.ok,
    offset: row.offset,
    duration: row.duration,
    startPercent: 100 * row.offset / finish,
    widthPercent: 100 * row.duration / finish
  }));
}

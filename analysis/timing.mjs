function duration(from, to) {
  return Number.isFinite(from) && Number.isFinite(to) && to >= from
    ? to - from
    : null;
}

function originPath(name, origin) {
  try {
    const url = new URL(name);
    return url.origin === origin ? url.pathname : null;
  } catch {
    return null;
  }
}

export function resourceSamples(entries, origin) {
  const result = [];
  for (const entry of entries) {
    const path = originPath(entry.name, origin);
    if (!path) continue;
    const viaWorker = entry.workerStart > 0;
    result.push({
      path,
      initiator: entry.initiatorType,
      start: entry.startTime,
      end: entry.responseEnd,
      duration: duration(entry.startTime, entry.responseEnd),
      firstByte: duration(entry.startTime, entry.responseStart),
      receive: duration(entry.responseStart, entry.responseEnd),
      transfer: entry.transferSize,
      encoded: entry.encodedBodySize,
      decoded: entry.decodedBodySize,
      viaWorker,
      protocol: entry.nextHopProtocol || null
    });
  }
  return result.sort((a, b) => a.start - b.start);
}

export function timingSummary(samples) {
  let transfer = 0;
  let encoded = 0;
  let workerRows = 0;
  let busy = 0;
  let until = -Infinity;
  let longest = null;
  for (const row of [...samples].sort((a, b) => a.start - b.start)) {
    transfer += row.transfer;
    encoded += row.encoded;
    if (row.viaWorker) workerRows++;
    if (row.end > until) {
      busy += row.end - Math.max(row.start, until);
      until = row.end;
    }
    if (!longest || row.duration > longest.duration) longest = row;
  }
  return {
    count: samples.length,
    transfer,
    encoded,
    workerRows,
    busy,
    longest: longest?.path ?? null,
    longestMs: longest?.duration ?? 0
  };
}

export function navigationSample(entry) {
  if (!entry) return null;
  return {
    navigation: entry.type,
    documentMs: duration(entry.startTime, entry.responseEnd),
    firstByteMs: duration(entry.startTime, entry.responseStart),
    interactiveMs: duration(entry.startTime, entry.domInteractive),
    loadMs: entry.loadEventEnd > 0 ? duration(entry.startTime, entry.loadEventEnd) : null,
    workerStart: entry.workerStart,
    bodyBytes: entry.decodedBodySize,
    transferBytes: entry.transferSize
  };
}

export function capturePage(perf, origin) {
  const navigation = navigationSample(perf.getEntriesByType("navigation")[0]);
  const resources = resourceSamples(perf.getEntriesByType("resource"), origin);
  return {
    at: new Date().toISOString(),
    navigation,
    resources,
    summary: timingSummary(resources)
  };
}

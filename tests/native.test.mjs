import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { readManifest, readCatalog } from "../catalog/manifest.mjs";
import { coverageReport, preparationSet } from "../catalog/coverage.mjs";
import { releaseDifference } from "../catalog/difference.mjs";
import { Inventory } from "../storage/inventory.mjs";
import { makePlan, openDecision } from "../analysis/plan.mjs";
import { estimatePlanTime, stageEvidence, backupImpact } from "../analysis/estimates.mjs";
import { costSummary, runOverview } from "../analysis/cost.mjs";
import { timingSummary } from "../analysis/timing.mjs";
import { parseReaderPath, serveReader } from "../delivery/route.mjs";
import { prepareEdition } from "../delivery/warm.mjs";
import { EditionService } from "../delivery/service.mjs";
import { startHost } from "../host/server.mjs";
import { TransferLedger } from "../host/ledger.mjs";

async function json(path) {
  return JSON.parse(await readFile(new URL("../dist/" + path, import.meta.url), "utf8"));
}

const morning = readManifest(await json("releases/harbor-morning.json"));
const evening = readManifest(await json("releases/harbor-evening.json"));

function inventory(manifest, profile) {
  return new Inventory([{
    edition: manifest.id,
    entries: preparationSet(manifest, profile).map(asset => ({
      url: asset.url, bytes: asset.bytes, storedAt: 1
    }))
  }]);
}

test("built catalog is traversable by edition and dependency", async () => {
  assert.deepEqual(readCatalog(await json("catalog.json")).editions.map(row => row.id),
    [morning.id, evening.id]);
  const ids = preparationSet(morning, "basic").map(asset => asset.id);
  assert.ok(ids.indexOf("reader-script") < ids.indexOf("shell"));
  assert.ok(ids.indexOf("quay-stations") < ids.indexOf("quay-article"));
  assert.equal(ids.includes("quay-legend"), false);
  assert.equal(preparationSet(morning, "illustrated").length, ids.length + 2);
  const bad = structuredClone(morning);
  bad.assets.find(asset => asset.id === "reader-script").needs.push("shell");
  assert.throws(() => readManifest(bad), /cyclic/);
});

test("address relocation and content update are distinct", () => {
  const rows = releaseDifference(morning, evening);
  assert.equal(rows.find(row => row.id === "quay-legend").status, "relocated");
  assert.equal(rows.find(row => row.id === "ridge-stations").status, "revised");
  assert.equal(rows.find(row => row.id === "quay-stations").status, "unchanged");
});

test("forecast counts a donor as writes and spends budget on download only", () => {
  const vault = inventory(morning, "basic");
  const forecast = makePlan(evening, vault, "basic");
  assert.ok(forecast.copyBytes > forecast.networkBytes);
  assert.equal(forecast.writeBytes, forecast.copyBytes + forecast.networkBytes);
  assert.equal(makePlan(evening, vault, "basic", forecast.networkBytes - 1).allowed, false);
  assert.equal(makePlan(evening, vault, "basic", forecast.networkBytes).allowed, true);
  assert.throws(() => makePlan(evening, vault, "basic", "1.5"), /预算/);
});

test("chapter coverage can differ from complete edition coverage", () => {
  const box = inventory(morning, "basic");
  const urls = box.usableUrls(morning.id, morning);
  const full = coverageReport(morning, urls);
  assert.equal(full.basic.ready, true);
  assert.equal(full.illustrated.ready, false);
  urls.delete(morning.assets.find(row => row.id === "ridge-stations").url);
  const partial = coverageReport(morning, urls);
  assert.equal(partial.chapters[0].base.ready, true);
  assert.deepEqual(partial.chapters[1].base.missing, ["ridge-stations"]);
});

test("opening requires a preparation receipt and inventory", async () => {
  const prepared = { profile: "basic" };
  assert.equal(openDecision({ manifest: morning, prepared: null }, inventory(morning, "basic")).open, false);
  assert.equal(openDecision({ manifest: morning, prepared }, new Inventory([])).reason, "incomplete");
  const record = { manifest: morning, prepared };
  const journal = { edition: async () => record };
  const route = parseReaderPath("/open/" + morning.id + "/");
  const blocked = await serveReader(route, journal, { inventory: async () => [] });
  assert.equal(blocked.status, 409);
  assert.equal(parseReaderPath("/open/" + morning.id + "/file/reader-script").asset, "reader-script");
  assert.equal(parseReaderPath("/open/" + morning.id + "/extra"), null);
});

test("run cost and timeline estimates keep failed downloads separate", () => {
  const sample = {
    source: "network", ok: true, url: "/asset", asset: "shell", bytes: 9,
    networkBytes: 9, duration: 8, offset: 1
  };
  const failed = { ...sample, ok: false, networkBytes: 3, duration: 7 };
  const run = { id: "a", started: 3, edition: morning.id, status: "partial", receipts: [sample, failed] };
  assert.equal(costSummary(run.receipts).networkBytes, 12);
  assert.equal(costSummary(run.receipts).completed, 1);
  const summary = runOverview([run, { ...run, id: "b", started: 18 }]);
  assert.equal(summary.repeated[0].extraBytes, 9);
  const evidence = stageEvidence([run]);
  const estimate = estimatePlanTime({ items: [
    { asset: { id: "shell", bytes: 9 }, source: "network" },
    { asset: { id: "figure", bytes: 4 }, source: "copy" }
  ] }, evidence);
  assert.equal(estimate.measuredMs, 8);
  assert.equal(estimate.unmeasuredItems, 1);
});

test("reclaim impact and concurrent timing intervals are independent", () => {
  const impacts = backupImpact([{ edition: "a", totalBytes: 60, uniqueBytes: 20 }],
    [{ manifest: { id: "a" }, decision: { open: true } }, { manifest: { id: "b" }, decision: { open: true } }]);
  assert.deepEqual(impacts[0].readyAfter, ["b"]);
  const timing = timingSummary([
    { path: "/a", start: 1, end: 7, duration: 6, transfer: 30, encoded: 10, viaWorker: true },
    { path: "/b", start: 5, end: 9, duration: 4, transfer: 31, encoded: 11, viaWorker: false }
  ]);
  assert.equal(timing.busy, 8);
  assert.equal(timing.workerRows, 1);
  assert.equal(timing.longest, "/a");
});

test("warm stops after incomplete payload and preserves completed cache entries", async () => {
  const stored = new Set();
  const vault = {
    inventory: async () => [],
    save: async (edition, asset, body) => {
      assert.equal(edition, morning.id);
      assert.equal(body.byteLength, asset.bytes);
      stored.add(asset.id);
    }
  };
  const journal = {
    begin: async run => assert.equal(run.status, "running"),
    finish: async (run, profile) => {
      assert.equal(run.status, "partial");
      assert.equal(profile, null);
    }
  };
  const run = await prepareEdition({
    manifest: morning, profile: "basic", vault, journal,
    fetcher: async path => {
      const file = await readFile(new URL("../dist" + path, import.meta.url));
      return new Response(path.includes("reader-script") ? file.subarray(0, 29) : file);
    }
  });
  assert.equal(run.status, "partial");
  assert.deepEqual([...stored], ["reader-style"]);
  assert.equal(run.receipts.at(-1).networkBytes, 29);
});

test("server distinguishes online preview, unattached offline URL and resource ledger", async () => {
  const host = await startHost();
  try {
    const get = path => fetch(host.origin + path);
    const unavailable = await get("/open/" + morning.id + "/");
    assert.equal(unavailable.status, 503);
    const preview = await get("/preview/" + morning.id + "/");
    assert.match(await preview.text(), /现场线路手册/);
    const catalog = await get("/catalog.json");
    assert.equal((await catalog.json()).schema, 1);
    const sw = await get("/delivery/worker.mjs");
    assert.equal(sw.headers.get("service-worker-allowed"), "/");
    const report = await (await get("/activity.json")).json();
    assert.equal(report.rows.length, 1);
    assert.equal(report.rows[0].path, "/preview/" + morning.id + "/");
  } finally {
    await host.close();
  }
});

test("ledger can slice completed requests by ordered cursor", () => {
  let now = 0;
  const ledger = new TransferLedger(() => ++now);
  const first = ledger.start("/first", "/a", null);
  const second = ledger.start("/second", "/a", "a");
  for (const item of [second, first]) {
    ledger.mark(item, 100);
    ledger.complete(item, 200, "finished");
    ledger.complete(item, 200, "interrupted");
  }
  const result = ledger.report();
  assert.equal(result.completedBytes, 200);
  assert.equal(result.repeated.length, 1);
  assert.deepEqual(ledger.report(first.id).rows.map(row => row.id), [second.id]);
});

function memoryJournal(records) {
  const editions = new Map(records.map(record => [record.manifest.id, record]));
  const events = [];
  let pin = null;
  let sequence = 0;
  return {
    editions: async () => [...editions.values()],
    edition: async id => editions.get(id),
    history: async () => [],
    pinHandover: async (edition, at) => { pin = { edition, at }; },
    clearHandover: async () => { pin = null; },
    handover: async () => ({
      pinned: pin?.edition ?? null,
      pinnedAt: pin?.at ?? null,
      events: [...events].sort((a, b) => b.started - a.started)
    }),
    addEvent: async event => { events.push({ ...event, id: "evt-" + (++sequence) }); }
  };
}

function serviceFor(record, boxes) {
  const vault = { inventory: async () => boxes, discard: async () => true };
  return new EditionService(vault, memoryJournal([record]), async () => {
    throw new Error("network not expected");
  });
}

test("pinning a ready edition fixes the handover version and logs a switch", async () => {
  const record = { manifest: morning, prepared: { profile: "basic" } };
  const service = serviceFor(record, [
    { edition: morning.id, entries: preparationSet(morning, "basic").map(asset => ({
      url: asset.url, bytes: asset.bytes, storedAt: 1
    })) }
  ]);
  const pinned = await service.dispatch({ action: "pin", edition: morning.id });
  assert.equal(pinned.pinned, morning.id);
  assert.equal(pinned.events.length, 1);
  assert.deepEqual(pinned.events.map(event => [event.kind, event.ok]), [["switch", true]]);
  const handover = await service.dispatch({ action: "handover" });
  assert.equal(handover.open, true);
  assert.equal(handover.edition, morning.id);
  assert.equal(handover.path, "/open/" + morning.id + "/");
});

test("pinning an unprepared edition is recorded as a failed switch and keeps no pin", async () => {
  const record = { manifest: evening, prepared: null };
  const service = serviceFor(record, []);
  const result = await service.dispatch({ action: "pin", edition: evening.id });
  assert.equal(result.pinned, null);
  assert.equal(result.events.length, 1);
  const event = result.events[0];
  assert.equal(event.ok, false);
  assert.equal(event.kind, "switch");
  const handover = await service.dispatch({ action: "handover" });
  assert.equal(handover.open, false);
  assert.equal(handover.reason, "unpinned");
});

test("a failed switch preserves the previously pinned readable edition", async () => {
  const morningBox = {
    edition: morning.id,
    entries: preparationSet(morning, "basic").map(asset => ({
      url: asset.url, bytes: asset.bytes, storedAt: 1
    }))
  };
  const journal = memoryJournal([
    { manifest: morning, prepared: { profile: "basic" } },
    { manifest: evening, prepared: null }
  ]);
  const vault = { inventory: async () => [morningBox], discard: async () => true };
  const service = new EditionService(vault, journal, async () => {
    throw new Error("network not expected");
  });
  await service.dispatch({ action: "pin", edition: morning.id });
  const failed = await service.dispatch({ action: "pin", edition: evening.id });
  assert.equal(failed.pinned, morning.id);
  const byEdition = new Map(failed.events.map(event => [event.edition, event.ok]));
  assert.equal(byEdition.get(morning.id), true);
  assert.equal(byEdition.get(evening.id), false);
  const handover = await service.dispatch({ action: "handover" });
  assert.equal(handover.open, true);
  assert.equal(handover.edition, morning.id);
});

test("a pinned edition that later loses a file is reported as unable to hand over", async () => {
  const fullBox = {
    edition: morning.id,
    entries: preparationSet(morning, "basic").map(asset => ({
      url: asset.url, bytes: asset.bytes, storedAt: 1
    }))
  };
  const journal = memoryJournal([{ manifest: morning, prepared: { profile: "basic" } }]);
  let boxes = [fullBox];
  const vault = { inventory: async () => boxes, discard: async () => true };
  const service = new EditionService(vault, journal, async () => {
    throw new Error("network not expected");
  });
  await service.dispatch({ action: "pin", edition: morning.id });
  assert.equal((await service.dispatch({ action: "handover" })).open, true);
  boxes = [{
    edition: morning.id,
    entries: fullBox.entries.filter(entry =>
      entry.url !== morning.assets.find(asset => asset.id === "ridge-stations").url)
  }];
  const broken = await service.dispatch({ action: "handover" });
  assert.equal(broken.open, false);
  assert.equal(broken.reason, "incomplete");
  assert.ok(broken.missing.includes("ridge-stations"));
  assert.equal((await journal.handover()).pinned, morning.id);
});

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { startHost } from "../host/server.mjs";
import { startBrowser, until } from "./cdp.mjs";

let failure = false;
let browser;
const host = await startHost({
  delivery({ asset }) {
    if (failure && asset.id === "ridge-stations") {
      return { chunkSize: 2048, delay: 25, stopAfter: 4096 };
    }
    return asset.kind === "stations" ? { chunkSize: 8192, delay: 8 } : undefined;
  }
});

function reportWindow(cursor) {
  const report = host.ledger.report(cursor);
  return {
    requests: report.rows.length,
    completedBytes: report.completedBytes,
    interruptedBytes: report.interruptedBytes,
    rows: report.rows.map(({ path, url, status, state, elapsed, bodyBytes }) =>
      ({ path, url, status, state, elapsed, bodyBytes }))
  };
}

const command = message => `(async()=>{const {workerCall}=await import('/desk/transport.mjs');return workerCall(${JSON.stringify(message)});})()`;
function click(client, selector) {
  return client.evaluate("document.querySelector(" + JSON.stringify(selector) + ").click()");
}

async function prepare(client, edition, selector, desired = "准备完成") {
  await click(client, '[data-edition="' + edition + '"]');
  await until(() => client.evaluate("document.querySelector('#start-warm')?.disabled === false"), "plan allows preparation");
  await click(client, selector);
  await until(() => client.evaluate(
    "document.querySelector('#feedback')?.textContent.includes(" + JSON.stringify(desired) + ")"
  ), desired);
  const state = await client.evaluate(command({ action: "snapshot" }));
  return state.runs.find(run => run.edition === edition);
}

async function readMarkup(client, chapter = "quay") {
  return until(() => client.evaluate(
    `document.querySelector('#chapter-content')?.dataset.chapter === '${chapter}' &&
    document.querySelector('#station-heading')?.textContent === '站点表' &&
    document.querySelector('#edition').textContent`
  ), "reader displays " + chapter);
}

async function observePage(client) {
  return client.evaluate(`({
    navigation: performance.getEntriesByType('navigation').map(e => e.toJSON())[0],
    resources: performance.getEntriesByType('resource').map(e => e.toJSON()),
    title: document.title
  })`);
}

function offline(client, setting) {
  return client.command("Network.emulateNetworkConditions",
    { offline: setting, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
}

const morning = "harbor-morning";
const evening = "harbor-evening";

try {
  browser = await startBrowser();
  const { client } = browser;
  await client.command("Page.navigate", { url: host.origin + "/" });
  const control = await until(() => client.evaluate(
    "document.querySelector('#worker-status')?.textContent.includes('已接管') && navigator.serviceWorker.controller.scriptURL"
  ), "first visit receives worker control");
  const cold = await until(async () => {
    const state = await client.evaluate(command({ action: "snapshot" }));
    return state.editions.length === 2 && state;
  }, "catalog registration");
  assert.equal(cold.occupancy.length, 0);
  assert.equal(cold.editions.some(row => row.decision.open), false);
  const firstPage = await observePage(client);

  const a = await prepare(client, morning, "#start-warm");
  assert.ok(a.cost.networkBytes > 0);
  assert.equal(a.cost.residentBytes, 0);
  assert.equal(a.cost.copyBytes, 0);
  const firstWarm = reportWindow(0);
  assert.equal(firstWarm.completedBytes, a.cost.networkBytes);
  assert.equal(firstWarm.requests, a.cost.completed);

  const cursor = host.ledger.report().cursor;
  const bPlan = await client.evaluate(command({ action: "plan", edition: evening, profile: "basic" }));
  assert.ok(bPlan.copyBytes > 0 && bPlan.networkBytes > 0);
  assert.ok(bPlan.copyBytes > bPlan.networkBytes);
  const b = await prepare(client, evening, "#start-warm");
  const switchWarm = reportWindow(cursor);
  assert.equal(b.cost.copyBytes, bPlan.copyBytes);
  assert.equal(switchWarm.completedBytes, bPlan.networkBytes);
  assert.equal(switchWarm.requests, b.receipts.filter(row => row.source === "network").length);
  assert.ok(switchWarm.rows.every(row => !firstWarm.rows.some(before => row.url === before.url)));

  const afterSwitch = host.ledger.report().cursor;
  const repeat = await prepare(client, evening, "#start-warm");
  const repeatWarm = reportWindow(afterSwitch);
  assert.equal(repeat.cost.networkBytes, 0);
  assert.equal(repeat.cost.residentBytes, bPlan.networkBytes + bPlan.copyBytes);
  assert.equal(repeatWarm.requests, 0);
  await click(client, "#tab-evidence");
  const evidenceRendered = await until(() => client.evaluate(
    "document.querySelector('#host-totals .metric-value')?.textContent && document.querySelector('#history-summary table')"
      + " && document.querySelector('#timing-table table') && document.querySelector('#delta-table table') && true"
  ), "cost and difference views display the run");
  assert.equal(evidenceRendered, true);
  await click(client, "#tab-preparation");

  await offline(client, true);
  const activityUnavailable = await client.evaluate("fetch('/activity.json').then(() => false, () => true)");
  assert.equal(activityUnavailable, true);

  await click(client, '[data-edition="' + morning + '"]');
  await until(() => client.evaluate("!document.querySelector('#pin-release').disabled"), "morning can be pinned");
  await click(client, "#pin-release");
  const pinnedState = await until(async () => {
    const state = await client.evaluate(command({ action: "snapshot" }));
    return state.handover.pinned === morning && state;
  }, "morning edition pinned as handover");
  assert.equal(pinnedState.handover.events.some(event => event.edition === morning && event.ok), true);
  const banner = await client.evaluate("document.querySelector('#handover-banner').hidden === false && document.querySelector('#handover-banner').innerText");
  assert.match(banner, /上午版/);

  const beforeOpen = client.events.length;
  await click(client, "#field-open");
  assert.match(await readMarkup(client), /上午版/);
  const readerUrl = await client.evaluate("location.pathname");
  assert.equal(readerUrl, "/open/" + morning + "/");
  await client.evaluate("location.hash='ridge'");
  assert.match(await readMarkup(client, "ridge"), /上午版/);
  const offlinePage = await observePage(client);
  const workerResponses = client.events.slice(beforeOpen)
    .filter(event => event.method === "Network.responseReceived")
    .map(event => event.params.response)
    .filter(response => response.url.startsWith(host.origin + "/open/"));
  assert.ok(workerResponses.some(response => response.url === host.origin + readerUrl && response.fromServiceWorker));
  assert.ok(workerResponses.filter(response => response.fromServiceWorker).length >= 7);
  assert.equal(reportWindow(afterSwitch).requests, 0);
  await offline(client, false);

  await client.command("Page.navigate", { url: host.origin + "/" });
  await until(() => client.evaluate(
    "document.querySelector('#worker-status')?.textContent.includes('已接管') && " +
    "document.querySelector('#handover-banner')?.innerText.includes('上午版')"
  ), "reopened workbench keeps the pinned morning edition");
  const reopened = await client.evaluate(command({ action: "snapshot" }));
  assert.equal(reopened.handover.pinned, morning);

  const switchToEvening = await client.evaluate(command({ action: "pin", edition: evening }));
  assert.equal(switchToEvening.pinned, evening);
  assert.equal(switchToEvening.events.find(event => event.edition === evening).ok, true);
  await click(client, "#tab-evidence");
  const handoverRows = await until(() => client.evaluate(
    "document.querySelector('#handover-table table') && Array.from(document.querySelectorAll('#handover-table tbody tr')).map(tr => tr.innerText)"
  ), "handover history lists both switches");
  assert.ok(handoverRows.some(row => row.includes("傍晚版") && row.includes("已交班")));
  assert.ok(handoverRows.some(row => row.includes("上午版") && row.includes("已交班")));
  const prepareRows = await client.evaluate("Array.from(document.querySelectorAll('#history-summary tbody tr')).map(tr => tr.innerText)");
  assert.ok(prepareRows.every(row => !row.includes("已交班")));
  await click(client, "#tab-preparation");
  await click(client, "#field-open");
  assert.match(await readMarkup(client), /傍晚版/);
  assert.equal(await client.evaluate("location.pathname"), "/open/" + evening + "/");
  await client.evaluate("location.hash='ridge'");
  assert.match(await readMarkup(client, "ridge"), /傍晚版/);
  await client.evaluate(`(() => {
    const input = document.querySelector('.station-tools input');
    input.value = 'MR-129';
    input.dispatchEvent(new Event('input'));
  })()`);
  assert.match(await client.evaluate("document.querySelector('tbody').innerText"), /MR-129/);

  const beforePreview = host.ledger.report().cursor;
  await client.command("Page.navigate", { url: host.origin + "/preview/" + morning + "/" });
  assert.match(await readMarkup(client), /上午版/);
  const previewPage = await observePage(client);
  const previewWarm = reportWindow(beforePreview);
  assert.ok(previewWarm.completedBytes > 0);
  assert.ok(previewWarm.rows.some(row => firstWarm.rows.some(before => row.url === before.url)));

  await client.command("Page.navigate", { url: host.origin + "/" });
  await until(() => client.evaluate("document.querySelector('#start-warm')?.disabled === false"), "reopen workbench");
  await client.evaluate(command({ action: "discard", edition: evening }));
  const inventoryAfterDiscard = await client.evaluate(command({ action: "snapshot" }));
  assert.equal(inventoryAfterDiscard.occupancy.some(row => row.edition === evening), false);
  assert.equal(inventoryAfterDiscard.handover.pinned, null);
  const denied = await client.evaluate(command({ action: "open", edition: evening }));
  assert.equal(denied.open, false);

  const failedSwitch = await client.evaluate(command({ action: "pin", edition: evening }));
  assert.equal(failedSwitch.pinned, null);
  const failedEvent = failedSwitch.events.find(event => event.edition === evening);
  assert.equal(failedEvent.ok, false);
  const handoverWhileEmpty = await client.evaluate(command({ action: "handover" }));
  assert.equal(handoverWhileEmpty.open, false);

  const beforeFailure = host.ledger.report().cursor;
  failure = true;
  const partial = await client.evaluate(command({ action: "prepare", edition: evening, profile: "basic" }));
  const failureWindow = reportWindow(beforeFailure);
  assert.equal(partial.status, "partial");
  const broken = partial.receipts.at(-1);
  assert.equal(broken.asset, "ridge-stations");
  assert.ok(broken.networkBytes > 0 && broken.networkBytes < broken.bytes);
  assert.equal((await client.evaluate(command({ action: "open", edition: evening }))).open, false);
  const partialSwitch = await client.evaluate(command({ action: "pin", edition: evening }));
  assert.equal(partialSwitch.pinned, null);
  assert.equal(partialSwitch.events.find(event => event.edition === evening && event.reason === "incomplete")?.ok, false);
  failure = false;
  const beforeRecovery = host.ledger.report().cursor;
  const recovery = await client.evaluate(command({ action: "prepare", edition: evening, profile: "basic" }));
  const recovered = reportWindow(beforeRecovery);
  assert.equal(recovery.status, "complete");
  assert.ok(recovery.cost.residentBytes > 0);
  assert.deepEqual(recovered.rows.map(row => row.path.split("/").at(-1)), ["ridge-stations.json"]);
  assert.equal((await client.evaluate(command({ action: "open", edition: evening }))).open, true);

  const repin = await client.evaluate(command({ action: "pin", edition: evening }));
  assert.equal(repin.pinned, evening);
  assert.equal(repin.events.find(event => event.edition === evening && event.ok)?.ok, true);

  const drop = inventoryAfterDiscard.editions.find(row => row.manifest.id === evening)
    .manifest.assets.find(asset => asset.id === "quay-stations").url;
  await client.evaluate(`caches.open('offline-cache-flow.resources.v1.harbor-evening').then(box=>box.delete(${JSON.stringify(drop)}))`);
  const lost = await client.evaluate(command({ action: "open", edition: evening }));
  assert.equal(lost.open, false);
  assert.ok(lost.missing.includes("quay-stations"));
  const handoverLost = await client.evaluate(command({ action: "handover" }));
  assert.equal(handoverLost.open, false);
  assert.equal(handoverLost.reason, "incomplete");
  assert.ok(handoverLost.missing.includes("quay-stations"));
  assert.equal(handoverLost.events.length, repin.events.length);
  const directStatus = await client.evaluate(`fetch('/open/harbor-evening/').then(r=>r.status)`);
  assert.equal(directStatus, 409);

  const output = {
    browser: browser.version.Browser,
    userAgent: browser.version["User-Agent"],
    checkedAt: new Date().toISOString(),
    origin: host.origin,
    workerController: control,
    firstPage, firstWarm: { run: a, network: firstWarm },
    switchWarm: { run: b, network: switchWarm },
    repeatWarm: { run: repeat, network: repeatWarm },
    offlineOpen: {
      activityUnavailable, page: offlinePage,
      responses: workerResponses.map(row => ({
        url: row.url, status: row.status, fromServiceWorker: row.fromServiceWorker
      })),
      upstreamAssetRequests: 0
    },
    onlinePreview: { page: previewPage, network: previewWarm },
    handover: {
      pinned: reopened.handover,
      failedSwitch: failedSwitch.events.find(event => event.edition === evening),
      partialSwitch: partialSwitch.events.find(event => event.edition === evening && event.reason === "incomplete"),
      recoveredPin: repin.events.find(event => event.edition === evening && event.ok),
      blockedByMissingFile: { reason: handoverLost.reason, missing: handoverLost.missing }
    },
    interrupted: { run: partial, network: failureWindow },
    recovery: { run: recovery, network: recovered },
    missingFile: { decision: lost, directStatus }
  };
  const outputIndex = process.argv.indexOf("--output");
  if (outputIndex !== -1) {
    const target = resolve(process.argv[outputIndex + 1]);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, JSON.stringify(output, null, 2) + "\n");
  }
  console.log(JSON.stringify({
    browser: output.browser,
    first: [firstWarm.requests, firstWarm.completedBytes],
    switched: [switchWarm.requests, switchWarm.completedBytes, b.cost.copyBytes],
    repeated: [repeatWarm.requests, repeat.cost.residentBytes],
    offlineWorkerResponses: workerResponses.length,
    interruptedReceived: broken.networkBytes,
    recovery: [recovered.requests, recovered.completedBytes],
    missingFileStatus: directStatus
  }));
} finally {
  try {
    await browser?.close();
  } finally {
    await host.close();
  }
}

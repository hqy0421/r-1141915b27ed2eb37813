import { Inventory } from "../storage/inventory.mjs";
import { makePlan, planBalance } from "../analysis/plan.mjs";
import { costSummary } from "../analysis/cost.mjs";

async function download(asset, fetcher, receipt) {
  const response = await fetcher(asset.url, { cache: "no-store" });
  if (response.status !== 200 || !response.body) {
    throw new Error(asset.id + " HTTP " + response.status);
  }
  const reader = response.body.getReader();
  const result = new Uint8Array(asset.bytes);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const offset = receipt.networkBytes;
      receipt.networkBytes += value.byteLength;
      if (receipt.networkBytes > asset.bytes) {
        await reader.cancel();
        throw new Error("resource exceeds declared size " + asset.id);
      }
      result.set(value, offset);
    }
  } finally {
    reader.releaseLock();
  }
  if (receipt.networkBytes !== asset.bytes) {
    throw new Error("incomplete resource " + asset.id);
  }
  const hash = await crypto.subtle.digest("SHA-256", result);
  const digest = [...new Uint8Array(hash)]
    .map(byte => byte.toString(16).padStart(2, "0")).join("");
  if (digest !== asset.digest) throw new Error("release content changed " + asset.id);
  return result;
}

async function acquire(item, edition, vault, fetcher, receipt) {
  const asset = item.asset;
  if (item.source === "resident") {
    const response = await vault.read(edition, asset);
    if (response) return;
    throw new Error("资源已从目标箱移除，请重新盘点");
  }
  if (item.source === "copy") {
    if (await vault.copy(item.donor, edition, asset)) return;
    throw new Error("来源箱已发生变化，请重新盘点");
  }
  const data = await download(asset, fetcher, receipt);
  await vault.save(edition, asset, data);
}

export async function prepareEdition({ manifest, profile, budget, vault, journal, fetcher, progress }) {
  const snapshot = new Inventory(await vault.inventory());
  const plan = makePlan(manifest, snapshot, profile, budget);
  const run = {
    id: crypto.randomUUID(),
    edition: manifest.id,
    profile,
    budget: plan.budget,
    estimate: plan.networkBytes,
    started: Date.now(),
    finished: null,
    status: "running",
    reason: "",
    receipts: []
  };
  await journal.begin(run);
  const start = performance.now();
  if (!plan.allowed) {
    run.status = "budget";
    run.reason = "预算还差 " + plan.deficit + " 字节";
  } else {
    for (const item of plan.items) {
      const receipt = {
        asset: item.asset.id,
        url: item.asset.url,
        kind: item.asset.kind,
        source: item.source,
        donor: item.donor,
        bytes: item.asset.bytes,
        networkBytes: 0,
        offset: performance.now() - start,
        duration: 0,
        ok: false,
        error: null
      };
      try {
        await acquire(item, manifest.id, vault, fetcher, receipt);
        receipt.ok = true;
      } catch (error) {
        receipt.error = error.message;
        run.reason = item.asset.label + " · " + error.message;
      }
      receipt.duration = performance.now() - start - receipt.offset;
      run.receipts.push(receipt);
      progress?.({
        edition: manifest.id,
        done: run.receipts.length,
        total: plan.items.length,
        asset: item.asset.label,
        ok: receipt.ok
      });
      if (!receipt.ok) break;
    }
    run.status = run.receipts.every(row => row.ok) ? "complete" : "partial";
  }
  run.finished = Date.now();
  run.cost = costSummary(run.receipts);
  run.balance = planBalance(plan, run.receipts);
  await journal.finish(run, run.status === "complete" ? profile : null);
  return run;
}

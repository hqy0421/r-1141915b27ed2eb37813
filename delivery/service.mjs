import { readManifest, identifier } from "../catalog/manifest.mjs";
import { Inventory } from "../storage/inventory.mjs";
import { makePlan, openDecision } from "../analysis/plan.mjs";
import { runOverview } from "../analysis/cost.mjs";
import { backupImpact, estimatePlanTime, stageEvidence } from "../analysis/estimates.mjs";
import { prepareEdition } from "./warm.mjs";

export class EditionService {
  constructor(vault, journal, fetcher) {
    this.vault = vault;
    this.journal = journal;
    this.fetcher = fetcher;
    this.tail = Promise.resolve();
  }

  exclusive(work) {
    const next = this.tail.then(work);
    this.tail = next.catch(() => {});
    return next;
  }

  async required(id) {
    identifier(id, "edition");
    const record = await this.journal.edition(id);
    if (!record) throw new Error("请先同步该版目录");
    return record;
  }

  async register(id) {
    identifier(id, "edition");
    const response = await this.fetcher("/releases/" + id + ".json", { cache: "no-store" });
    if (!response.ok) throw new Error("无法读取发布清单 " + id);
    const manifest = readManifest(await response.json());
    if (manifest.id !== id) throw new Error("清单版号不同");
    await this.journal.record(manifest);
    return manifest;
  }

  async snapshot() {
    const [records, boxes, runs] = await Promise.all([
      this.journal.editions(),
      this.vault.inventory(),
      this.journal.history()
    ]);
    const inventory = new Inventory(boxes);
    const editions = records.map(record => ({
      manifest: record.manifest,
      registered: record.registered,
      prepared: record.prepared,
      decision: openDecision(record, inventory)
    }));
    const occupancy = inventory.occupancy();
    return {
      editions,
      occupancy,
      backupImpact: backupImpact(occupancy, editions),
      duplicated: inventory.duplicated(),
      runs,
      overview: runOverview(runs)
    };
  }

  async dispatch(message, progress) {
    const id = message.edition;
    switch (message.action) {
      case "register":
        return this.exclusive(() => this.register(id));
      case "snapshot":
        return this.snapshot();
      case "plan": {
        const record = await this.required(id);
        const [boxes, history] = await Promise.all([this.vault.inventory(), this.journal.history()]);
        const plan = makePlan(record.manifest, new Inventory(boxes), message.profile, message.budget);
        plan.timing = estimatePlanTime(plan, stageEvidence(history));
        return plan;
      }
      case "prepare":
        return this.exclusive(async () => {
          const record = await this.required(id);
          return prepareEdition({
            manifest: record.manifest,
            profile: message.profile,
            budget: message.budget,
            vault: this.vault,
            journal: this.journal,
            fetcher: this.fetcher,
            progress
          });
        });
      case "open": {
        const record = await this.required(id);
        return openDecision(record, new Inventory(await this.vault.inventory()));
      }
      case "discard":
        return this.exclusive(async () => {
          await this.required(id);
          await this.journal.forget(id);
          return { removed: await this.vault.discard(id) };
        });
      default:
        throw new Error("未知工作台操作");
    }
  }
}

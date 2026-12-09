import { openDecision } from "../analysis/plan.mjs";
import { Inventory } from "../storage/inventory.mjs";

export function parseReaderPath(path) {
  const match = /^\/(open|preview)\/([a-z][a-z0-9-]{0,63})\/(?:file\/([a-z][a-z0-9-]{0,63}))?$/.exec(path);
  if (!match) return null;
  return {
    mode: match[1],
    edition: match[2],
    asset: match[3] || "shell",
    document: !match[3]
  };
}

function unavailable(message, status = 409) {
  return new Response(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }
  });
}

export async function serveReader(route, journal, vault) {
  const record = await journal.edition(route.edition);
  if (!record) return unavailable("设备上没有这个发布", 404);
  if (route.document) {
    const decision = openDecision(record, new Inventory(await vault.inventory()));
    if (!decision.open) {
      return unavailable("发布尚不能离线打开：" + decision.reason + " " + decision.missing.join(", "));
    }
  }
  const asset = record.manifest.assets.find(row => row.id === route.asset);
  if (!asset) return unavailable("资料不存在", 404);
  const response = await vault.read(route.edition, asset);
  if (!response) return unavailable("该文件尚未备入此发布箱", 404);
  return response;
}

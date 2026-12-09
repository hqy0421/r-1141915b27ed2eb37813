import { cp, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { compileEditions } from "../host/assets.mjs";
import { editions } from "../samples/releases.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const target = join(root, "dist");
await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
const modules = ["desk", "analysis", "catalog", "delivery", "storage"];
for (const dir of modules) {
  await cp(join(root, dir), join(target, dir), { recursive: true });
}
const manifests = await compileEditions(target, join(root, "desk"), editions);
const byteTotals = manifests.map(manifest => ({
  id: manifest.id,
  assets: manifest.assets.length,
  bytes: manifest.assets.reduce((sum, asset) => sum + asset.bytes, 0)
}));
const folders = await readdir(join(target, "assets"));
for (const item of manifests.flatMap(release => release.assets)) {
  const content = await readFile(join(target, ...item.url.slice(1).split("/")));
  if (content.length !== item.bytes) throw new Error("missing build asset " + item.id);
}
console.log(JSON.stringify({ editions: byteTotals, distinctDigests: folders.length }));

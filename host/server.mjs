import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseReaderPath } from "../delivery/route.mjs";
import { readCatalog, readManifest } from "../catalog/manifest.mjs";
import { media } from "./assets.mjs";
import { TransferLedger } from "./ledger.mjs";

const defaultRoot = fileURLToPath(new URL("../dist/", import.meta.url));
const workerPath = "/delivery/worker.mjs";
const formats = {
  ".mjs": media.js,
  ".html": media.html,
  ".css": media.css,
  ".json": media.json,
  ".svg": media.svg
};

function reply(res, status, body, type = "text/plain; charset=utf-8", extra = {}) {
  const bytes = Buffer.from(body);
  res.writeHead(status, {
    "content-type": type,
    "content-length": bytes.length,
    "cache-control": "no-store",
    ...extra
  });
  res.end(bytes);
}

function staticPath(path) {
  if (path === "/") return "desk/index.html";
  if (/^\/(desk|analysis|catalog|delivery|storage)\/[a-z][a-z0-9.-]+\.(mjs|css)$/.test(path)) {
    return path.slice(1);
  }
  if (path === "/catalog.json" || /^\/releases\/[a-z][a-z0-9-]*\.json$/.test(path)) {
    return path.slice(1);
  }
  return null;
}

async function loadReleases(root) {
  const catalog = readCatalog(JSON.parse(await readFile(join(root, "catalog.json"), "utf8")));
  const manifests = new Map();
  const files = new Map();
  for (const edition of catalog.editions) {
    const file = join(root, "releases", edition.id + ".json");
    const manifest = readManifest(JSON.parse(await readFile(file, "utf8")));
    manifests.set(edition.id, manifest);
    for (const asset of manifest.assets) files.set(asset.url, asset);
  }
  return { manifests, files };
}

async function bodyFrom(root, path) {
  return readFile(join(root, ...path.split("/").filter(Boolean)));
}

function writePart(res, part) {
  return new Promise(resolve => {
    res.write(part, resolve);
  });
}

export async function streamAsset(req, res, root, target, ledger, delivery) {
  const { edition, asset, route } = target;
  const body = await bodyFrom(root, asset.url);
  const settings = await delivery?.(target) ?? {};
  const row = ledger.start(route, asset.url, edition);
  res.once("finish", () => ledger.complete(row, res.statusCode, "finished"));
  res.once("close", () => ledger.complete(row, res.statusCode, "interrupted"));
  if (settings.status && settings.status !== 200) {
    return reply(res, settings.status, "发布资源暂不可用");
  }
  const chunk = settings.chunkSize ?? body.length;
  const step = Math.max(1, chunk);
  res.writeHead(200, {
    "content-type": asset.type,
    "content-length": body.length,
    "etag": '"' + asset.digest + '"',
    "cache-control": "no-store"
  });
  for (let offset = 0; offset < body.length && !res.destroyed && !req.aborted; offset += step) {
    if (settings.delay) await new Promise(resolve => setTimeout(resolve, settings.delay));
    if (res.destroyed) break;
    const remaining = (settings.stopAfter ?? body.length) - offset;
    if (remaining <= 0) {
      res.destroy();
      break;
    }
    const part = body.subarray(offset, offset + Math.min(step, remaining));
    ledger.mark(row, part.length);
    await writePart(res, part);
  }
  if (!res.destroyed) res.end();
}

export async function startHost({ root = defaultRoot, port = 0, delivery } = {}) {
  const releases = await loadReleases(root);
  const ledger = new TransferLedger();
  async function handle(req, res) {
    if (req.method !== "GET") return reply(res, 405, "仅提供读取");
    const url = new URL(req.url, "http://127.0.0.1");
    const path = url.pathname;
    if (path === "/activity.json") {
      const since = Number(url.searchParams.get("since"));
      const report = ledger.report(Number.isSafeInteger(since) && since > 0 ? since : 0);
      return reply(res, 200, JSON.stringify(report), media.json);
    }
    const route = parseReaderPath(path);
    if (route?.mode === "open") {
      return reply(res, 503, "请从受 Service Worker 控制的工作台打开缓存发布");
    }
    const edition = route?.edition ?? null;
    const asset = route
      ? releases.manifests.get(edition)?.assets.find(item => item.id === route.asset)
      : releases.files.get(path);
    if (asset) {
      return streamAsset(req, res, root, { edition, asset, route: path }, ledger, delivery);
    }
    const name = staticPath(path);
    if (!name) return reply(res, 404, "没有这份本地资料");
    const bytes = await bodyFrom(root, name);
    const workerHeaders = path === workerPath ? { "service-worker-allowed": "/" } : {};
    return reply(res, 200, bytes, formats[extname(name)], workerHeaders);
  }
  const server = createServer((req, res) => {
    handle(req, res).catch(error => {
      if (res.headersSent) return res.destroy();
      if (error.code === "ENOENT") return reply(res, 404, "本地文件缺失");
      reply(res, 500, "无法提供本地资料");
      process.stderr.write(error.stack + "\n");
    });
  });
  await new Promise((ready, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", ready);
  });
  return {
    origin: "http://127.0.0.1:" + server.address().port,
    ledger,
    close: () => new Promise((ready, reject) => server.close(error =>
      error ? reject(error) : ready()
    ))
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.OFFLINE_CACHE_PORT ?? 4170);
  const host = await startHost({ port });
  console.log("OfflineCacheFlow " + host.origin);
}

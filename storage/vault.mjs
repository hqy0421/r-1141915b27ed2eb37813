import { identifier } from "../catalog/manifest.mjs";

const prefix = "offline-cache-flow.resources.v1.";

export function boxName(edition) {
  return prefix + identifier(edition, "edition");
}

function editionFromName(name) {
  if (!name.startsWith(prefix)) return null;
  const edition = name.slice(prefix.length);
  return /^[a-z][a-z0-9-]{0,63}$/.test(edition) ? edition : null;
}

export class ResourceVault {
  constructor(storage, origin) {
    this.storage = storage;
    this.origin = origin;
  }

  address(asset) {
    return new URL(asset.url, this.origin).href;
  }

  async editions() {
    const names = await this.storage.keys();
    return names.map(editionFromName).filter(Boolean).sort();
  }

  async inventory() {
    const boxes = [];
    for (const edition of await this.editions()) {
      const cache = await this.storage.open(boxName(edition));
      const entries = [];
      for (const request of await cache.keys()) {
        const url = new URL(request.url);
        if (url.origin !== this.origin) continue;
        const response = await cache.match(request);
        if (!response) continue;
        entries.push({
          url: url.pathname,
          bytes: Number(response.headers.get("x-stored-bytes")) || 0,
          type: response.headers.get("content-type") || "",
          storedAt: Number(response.headers.get("x-stored-at")) || 0
        });
      }
      boxes.push({ edition, entries });
    }
    return boxes;
  }

  async read(edition, asset) {
    const name = boxName(edition);
    if (!(await this.storage.has(name))) return undefined;
    const cache = await this.storage.open(name);
    return cache.match(this.address(asset));
  }

  async save(edition, asset, data) {
    if (data.byteLength !== asset.bytes) {
      throw new Error("incomplete response for " + asset.id);
    }
    const response = new Response(data, {
      headers: {
        "content-type": asset.type,
        "x-stored-bytes": String(data.byteLength),
        "x-stored-at": String(Date.now()),
        "cache-control": "no-store"
      }
    });
    const box = await this.storage.open(boxName(edition));
    await box.put(this.address(asset), response);
  }

  async copy(from, to, asset) {
    const response = await this.read(from, asset);
    if (!response) return false;
    const data = await response.arrayBuffer();
    if (data.byteLength !== asset.bytes) return false;
    await this.save(to, asset, data);
    return true;
  }

  async discard(edition) {
    return this.storage.delete(boxName(edition));
  }
}

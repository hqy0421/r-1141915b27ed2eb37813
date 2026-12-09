export class Inventory {
  constructor(boxes) {
    this.boxes = new Map();
    this.copies = new Map();
    for (const box of boxes) {
      const entries = new Map();
      this.boxes.set(box.edition, entries);
      for (const entry of box.entries) {
        entries.set(entry.url, entry);
        const owners = this.copies.get(entry.url) ?? [];
        owners.push(box.edition);
        this.copies.set(entry.url, owners);
      }
    }
  }

  present(edition, asset) {
    const entry = this.boxes.get(edition)?.get(asset.url);
    return entry?.bytes === asset.bytes;
  }

  usableUrls(edition, manifest) {
    const urls = new Set();
    for (const asset of manifest.assets) {
      if (this.present(edition, asset)) urls.add(asset.url);
    }
    return urls;
  }

  sourceFor(edition, asset) {
    if (this.present(edition, asset)) {
      return { source: "resident", donor: edition };
    }
    for (const donor of this.copies.get(asset.url) ?? []) {
      if (this.present(donor, asset)) {
        return { source: "copy", donor };
      }
    }
    return { source: "network", donor: null };
  }

  occupancy() {
    const rows = [];
    for (const [edition, entries] of this.boxes) {
      let totalBytes = 0;
      let uniqueBytes = 0;
      let oldest = null;
      let newest = null;
      for (const entry of entries.values()) {
        totalBytes += entry.bytes;
        if (this.copies.get(entry.url).length === 1) uniqueBytes += entry.bytes;
        if (oldest === null || entry.storedAt < oldest) oldest = entry.storedAt;
        if (newest === null || entry.storedAt > newest) newest = entry.storedAt;
      }
      rows.push({
        edition,
        files: entries.size,
        totalBytes,
        uniqueBytes,
        sharedBytes: totalBytes - uniqueBytes,
        oldest,
        newest
      });
    }
    return rows.sort((a, b) => b.totalBytes - a.totalBytes);
  }

  duplicated() {
    const rows = [];
    for (const [url, owners] of this.copies) {
      if (owners.length < 2) continue;
      const bytes = this.boxes.get(owners[0]).get(url).bytes;
      rows.push({
        url,
        owners: [...owners],
        bytes,
        extra: bytes * (owners.length - 1)
      });
    }
    return rows.sort((a, b) => b.extra - a.extra || a.url.localeCompare(b.url));
  }
}

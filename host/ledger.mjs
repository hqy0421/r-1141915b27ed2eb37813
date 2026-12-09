export class TransferLedger {
  constructor(now = () => performance.now(), capacity = 2000) {
    this.now = now;
    this.capacity = capacity;
    this.sequence = 0;
    this.records = [];
    this.active = new Map();
  }

  start(path, url, edition) {
    const item = {
      id: ++this.sequence,
      path,
      url,
      edition,
      started: this.now(),
      bodyBytes: 0,
      status: null
    };
    this.active.set(item.id, item);
    return item;
  }

  mark(item, count) {
    item.bodyBytes += count;
  }

  complete(item, status, state) {
    if (!this.active.delete(item.id)) return;
    this.records.push({
      ...item,
      elapsed: Math.max(0, this.now() - item.started),
      status,
      state
    });
    const excess = this.records.length - this.capacity;
    if (excess > 0) this.records.splice(0, excess);
  }

  report(since = 0) {
    const rows = this.records.filter(row => row.id > since).sort((a, b) => a.id - b.id);
    const grouped = new Map();
    let completedBytes = 0;
    let interruptedBytes = 0;
    let errors = 0;
    for (const row of rows) {
      if (row.state !== "finished") interruptedBytes += row.bodyBytes;
      if (row.status === 200 && row.state === "finished") completedBytes += row.bodyBytes;
      if (row.status !== 200) errors++;
      const group = grouped.get(row.url) ?? {
        url: row.url,
        count: 0,
        bodyBytes: 0,
        completed: 0
      };
      group.count++;
      group.bodyBytes += row.bodyBytes;
      if (row.state === "finished" && row.status === 200) group.completed++;
      grouped.set(row.url, group);
    }
    const repeated = [...grouped.values()]
      .filter(group => group.completed > 1)
      .sort((a, b) => b.bodyBytes - a.bodyBytes || a.url.localeCompare(b.url));
    return {
      cursor: this.sequence,
      oldest: this.records[0]?.id ?? null,
      active: this.active.size,
      completedBytes,
      interruptedBytes,
      errors,
      repeated,
      rows
    };
  }
}

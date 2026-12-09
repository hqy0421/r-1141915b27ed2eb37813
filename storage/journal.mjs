const databaseName = "offline-cache-flow.journal.v1";
const tables = ["editions", "runs", "events"];
const handoverKey = "pinned";

function openDatabase(factory) {
  return new Promise((resolve, reject) => {
    const request = factory.open(databaseName, 2);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (request.oldVersion < 1) {
        database.createObjectStore("editions", { keyPath: "id" });
        const runs = database.createObjectStore("runs", { keyPath: "id" });
        runs.createIndex("edition", "edition");
        runs.createIndex("started", "started");
      }
      if (request.oldVersion < 2) {
        const events = database.createObjectStore("events", { keyPath: "id" });
        events.createIndex("started", "started");
        events.createIndex("edition", "edition");
        database.createObjectStore("handover");
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
  });
}

function transact(database, names, mode, perform) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction(names, mode);
    let request;
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("journal transaction aborted"));
    try {
      request = perform(tx);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

export class Journal {
  constructor(factory) {
    this.database = openDatabase(factory);
  }

  async edition(id) {
    return transact(await this.database, ["editions"], "readonly", tx =>
      tx.objectStore("editions").get(id)
    );
  }

  async editions() {
    return transact(await this.database, ["editions"], "readonly", tx =>
      tx.objectStore("editions").getAll()
    );
  }

  async record(manifest) {
    const db = await this.database;
    return transact(db, ["editions"], "readwrite", tx => {
      const store = tx.objectStore("editions");
      const get = store.get(manifest.id);
      get.onsuccess = () => {
        const previous = get.result;
        store.put({
          id: manifest.id,
          manifest,
          prepared: previous?.prepared ?? null,
          registered: previous?.registered ?? Date.now()
        });
      };
    });
  }

  async begin(run) {
    return transact(await this.database, ["runs"], "readwrite", tx =>
      tx.objectStore("runs").add(run)
    );
  }

  async finish(run, profile) {
    return transact(await this.database, tables, "readwrite", tx => {
      tx.objectStore("runs").put(run);
      if (!profile) return;
      const editions = tx.objectStore("editions");
      const get = editions.get(run.edition);
      get.onsuccess = () => {
        const edition = get.result;
        if (!edition) {
          tx.abort();
          return;
        }
        const keepFull = edition.prepared?.profile === "illustrated";
        edition.prepared = {
          run: run.id,
          profile: keepFull ? "illustrated" : profile,
          at: run.finished
        };
        editions.put(edition);
      };
    });
  }

  async history(edition) {
    const db = await this.database;
    const rows = await transact(db, ["runs"], "readonly", tx => {
      const store = tx.objectStore("runs");
      return edition ? store.index("edition").getAll(edition) : store.getAll();
    });
    return rows.sort((a, b) => b.started - a.started || a.id.localeCompare(b.id));
  }

  async handover() {
    const db = await this.database;
    const state = await transact(db, ["handover"], "readonly", tx =>
      tx.objectStore("handover").get(handoverKey)
    );
    const events = await transact(db, ["events"], "readonly", tx =>
      tx.objectStore("events").getAll()
    );
    return {
      pinned: state?.edition ?? null,
      pinnedAt: state?.at ?? null,
      events: events.sort((a, b) => b.started - a.started || a.id.localeCompare(b.id))
    };
  }

  async pinHandover(edition, at) {
    const db = await this.database;
    return transact(db, ["handover"], "readwrite", tx => {
      tx.objectStore("handover").put({ key: handoverKey, edition, at }, handoverKey);
    });
  }

  async clearHandover() {
    const db = await this.database;
    return transact(db, ["handover"], "readwrite", tx =>
      tx.objectStore("handover").delete(handoverKey)
    );
  }

  async addEvent(event) {
    return transact(await this.database, ["events"], "readwrite", tx =>
      tx.objectStore("events").add(event)
    );
  }

  async forget(id) {
    const db = await this.database;
    await transact(db, ["editions", "handover"], "readwrite", tx => {
      const store = tx.objectStore("editions");
      const request = store.get(id);
      request.onsuccess = () => {
        if (!request.result) return;
        const record = request.result;
        record.prepared = null;
        store.put(record);
      };
      const pin = tx.objectStore("handover").get(handoverKey);
      pin.onsuccess = () => {
        if (pin.result?.edition === id) tx.objectStore("handover").delete(handoverKey);
      };
    });
  }
}

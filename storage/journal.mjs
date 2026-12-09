const databaseName = "offline-cache-flow.journal.v1";
const tables = ["editions", "runs"];

function openDatabase(factory) {
  return new Promise((resolve, reject) => {
    const request = factory.open(databaseName, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore("editions", { keyPath: "id" });
      const runs = database.createObjectStore("runs", { keyPath: "id" });
      runs.createIndex("edition", "edition");
      runs.createIndex("started", "started");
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

  async forget(id) {
    const db = await this.database;
    await transact(db, ["editions"], "readwrite", tx => {
      const store = tx.objectStore("editions");
      const request = store.get(id);
      request.onsuccess = () => {
        if (!request.result) return;
        const record = request.result;
        record.prepared = null;
        store.put(record);
      };
    });
  }
}

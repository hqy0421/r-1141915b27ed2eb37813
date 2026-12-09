import { ResourceVault } from "../storage/vault.mjs";
import { Journal } from "../storage/journal.mjs";
import { EditionService } from "./service.mjs";
import { parseReaderPath, serveReader } from "./route.mjs";

const store = new ResourceVault(self.caches, self.location.origin);
const journal = new Journal(self.indexedDB);
const service = new EditionService(store, journal, (...args) => fetch(...args));

self.addEventListener("install", event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("message", event => {
  const port = event.ports[0];
  if (!port) return;
  async function respond() {
    try {
      const result = await service.dispatch(event.data, value =>
        port.postMessage({ type: "progress", value })
      );
      port.postMessage({ type: "result", value: result });
    } catch (error) {
      port.postMessage({ type: "error", message: error.message });
    } finally {
      port.close();
    }
  }
  event.waitUntil(respond());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const route = parseReaderPath(url.pathname);
  if (route?.mode === "open") {
    event.respondWith(serveReader(route, journal, store));
  }
});

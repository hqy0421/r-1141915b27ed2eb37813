import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const deadlineMs = 15000;

export async function until(read, description, timeout = deadlineMs) {
  const stop = performance.now() + timeout;
  let lastError;
  while (performance.now() < stop) {
    try {
      const result = await read();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await delay(40);
  }
  throw new Error("Timed out: " + description + (lastError ? " (" + lastError.message + ")" : ""));
}

async function browserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Pick the next locally installed Chromium.
    }
  }
  throw new Error("Set CHROME_PATH to a local Chromium executable");
}

class Connection {
  constructor(socket) {
    this.socket = socket;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      if (!message.id) {
        this.events.push(message);
        return;
      }
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timeout);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    });
    socket.addEventListener("close", () => {
      for (const request of this.pending.values()) {
        clearTimeout(request.timeout);
        request.reject(new Error("Chromium connection closed"));
      }
      this.pending.clear();
    });
  }

  command(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Chromium did not respond: " + method));
      }, deadlineMs);
      this.pending.set(id, { resolve, reject, timeout });
      try {
        this.socket.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timeout);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  async evaluate(expression) {
    const result = await this.command("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true, userGesture: true
    });
    if (result.exceptionDetails) {
      const error = result.exceptionDetails;
      throw new Error(error.exception?.description ?? error.text);
    }
    return result.result.value;
  }
}

export async function startBrowser() {
  const executable = await browserExecutable();
  const workspace = resolve(".work", "chromium");
  await mkdir(workspace, { recursive: true });
  const profile = await mkdtemp(join(workspace, "probe-"));
  const browser = spawn(executable, [
    "--headless=new",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--disable-default-apps",
    "--remote-debugging-port=0",
    "--user-data-dir=" + profile,
    "about:blank"
  ], { windowsHide: true, stdio: "ignore" });
  browser.on("error", () => {});
  try {
    const port = await until(async () =>
      (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\r?\n/)[0],
    "Chromium DevTools port");
    const endpoint = "http://127.0.0.1:" + port;
    const version = await (await fetch(endpoint + "/json/version")).json();
    const targets = await (await fetch(endpoint + "/json/list")).json();
    const page = targets.find(target => target.type === "page");
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("DevTools WebSocket timeout")), deadlineMs);
      socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
      socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error("DevTools WebSocket error")); }, { once: true });
    });
    const client = new Connection(socket);
    await Promise.all([
      client.command("Network.enable"),
      client.command("Page.enable"),
      client.command("Runtime.enable")
    ]);
    return {
      client,
      version,
      close: async () => {
        await client.command("Browser.close").catch(() => {});
        if (browser.exitCode === null) {
          await until(() => browser.exitCode !== null, "Chromium process exit", 2000)
            .catch(() => browser.kill());
        }
        socket.close();
      }
    };
  } catch (error) {
    browser.kill();
    throw error;
  }
}

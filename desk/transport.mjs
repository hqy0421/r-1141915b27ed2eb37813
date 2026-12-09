let connection;

export function connectWorker() {
  if (connection) return connection;
  connection = establish().catch(error => {
    connection = undefined;
    throw error;
  });
  return connection;
}

async function establish() {
  const container = navigator.serviceWorker;
  if (!container) throw new Error("此浏览器不能启用设备缓存");
  await container.register("/delivery/worker.mjs", { type: "module", scope: "/" });
  await container.ready;
  if (container.controller) return container.controller;
  return new Promise((resolve, reject) => {
    function remove() {
      clearTimeout(timeout);
      container.removeEventListener("controllerchange", check);
    }
    function check() {
      if (!container.controller) return;
      remove();
      resolve(container.controller);
    }
    const timeout = setTimeout(() => {
      remove();
      reject(new Error("等待设备接管超时，请重新打开工作台"));
    }, 10000);
    container.addEventListener("controllerchange", check);
    check();
  });
}

export async function workerCall(message, onProgress) {
  const initial = await connectWorker();
  const worker = navigator.serviceWorker.controller ?? initial;
  const channel = new MessageChannel();
  return new Promise((resolve, reject) => {
    function finish() {
      clearTimeout(timeout);
      channel.port1.close();
    }
    const timeout = setTimeout(() => {
      finish();
      reject(new Error("设备仍未回复。重新盘点可查看已写入的文件。"));
    }, 120000);
    channel.port1.onmessageerror = () => {
      finish();
      reject(new Error("无法读取设备返回"));
    };
    channel.port1.onmessage = event => {
      const response = event.data;
      if (response.type === "progress") {
        onProgress?.(response.value);
        return;
      }
      finish();
      if (response.type === "result") resolve(response.value);
      else reject(new Error(response.message || "设备操作失败"));
    };
    try {
      worker.postMessage(message, [channel.port2]);
    } catch (error) {
      finish();
      reject(error);
    }
  });
}

export async function readJson(path) {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error("本地目录读取失败 (" + response.status + ")");
  return response.json();
}

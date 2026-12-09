# OfflineCacheFlow

离线线路资料工作台。值班员在联网时准备发布，随后从同一设备打开已有线路手册。在本地生成两个发布版，使用真实 Service Worker、Cache Storage 和 IndexedDB。发布资源通过回环 HTTP 提供。

## Windows 启动

在本目录使用 Node.js 22.13 或更新版本及 npm。项目没有第三方包，锁文件随源码交付。

```powershell
npm.cmd ci --offline --no-audit --no-fund --cache ./.work/npm
npm.cmd run build
npm.cmd start
```

打开 [本机工作台](http://127.0.0.1:4170/)。需要改端口时，在同一 PowerShell 窗口设置 `$env:OFFLINE_CACHE_PORT = '4180'` 后再启动。各端口使用独立的浏览器缓存。准备工作台初次进入需要在线连接回环主机。可在联网时打开工作台后切断浏览器连接，再使用已经准备的发布入口。已保存的直接链接也由工作线程处理。

## 使用样本

1. 选择「海湾线路 · 上午版」。准备范围选择基础手册与站点表，保持预算为空，点击「准备此发布」。「取件证据」中的运行收据会列出网络下载。
2. 切换到「海湾线路 · 傍晚版」。首次准备傍晚版时，计划会把原址未换的内容列为跨箱复制，把变更后的正文、目录与站点表列为网络下载。再次准备傍晚版时，对应文件已在本箱。
3. 在 Chromium 开发者工具 Network 面板切换 Offline，再从原工作台点击「离线打开」，可进入 `/open/harbor-evening/`。切换到山脊联络线，输入 `MR-129` 查看傍晚版新增站点。「打开交班手册」选取当前盘点中可用的最新发布。
4. 回到在线状态，点击「在线预览」通过 `/preview/harbor-evening/` 查看主机提供的同版手册。要在离线阅读里查看线路图例，先选择含图例范围完成准备，再按「显示图例」。
5. 「设备空间」会列出每个发布箱的实际资源体积、跨箱副本与清空后的剩余可读发布。「取件证据」会显示发布差异、设备收据、当前页 Resource Timing 与回环主机响应账本。

主机账本的响应体计数、工作线程收据中的实际接收字节、Resource Timing 的传输计数分别来自不同测量点。重新启动回环进程会清空主机账本。设备资源和运行收据保存在当前浏览器配置及当前来源下。

## 验证

```powershell
npm.cmd run build
npm.cmd test
npm.cmd run test:browser -- --output ./.work/browser-evidence.json
```

探针默认定位本机 Chrome 或 Edge。其他安装位置可设置 `$env:CHROME_PATH`。它在项目的 `.work/chromium` 下建立独立 Chromium 配置，启动临时回环端口，然后通过真实工作台按钮准备与打开发布。探针还会测量掉线、恢复和单文件丢失。Node 原生测试覆盖发布图、目录、差异、成本、离线可用性和回环响应。没有公共主机依赖。

## 源码入口

- `host/server.mjs` 提供主机服务，`host/assets.mjs` 产生带摘要地址的阅读资产。
- `desk/index.html` 和 `desk/main.mjs` 是准备工作台，`desk/reader.mjs` 是现场阅读入口。
- `delivery/worker.mjs` 发布 Service Worker，`delivery/service.mjs` 处理准备、盘点、打开和清箱请求。

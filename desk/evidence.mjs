import { costByKind, costSummary, receiptTimeline } from "../analysis/cost.mjs";
import { releaseDifference, summarizeDifference } from "../catalog/difference.mjs";
import { byteSpan, byId, dateLabel, element, metrics, milliseconds, namedUrl, option, table } from "./dom.mjs";
import { sourceNames, statusNames } from "./preparation.mjs";

const statusLabels = {
  introduced: "新增",
  retired: "移除",
  unchanged: "沿用",
  relocated: "换址",
  revised: "内容更新"
};

const kindLabels = {
  shell: "入口", index: "目录", article: "正文",
  stations: "站点表", legend: "图例", style: "样式", script: "程序"
};

function graphBar(row) {
  const track = element("div", "track");
  const segment = element("span", "segment segment-" + row.source);
  segment.style.left = row.startPercent + "%";
  segment.style.width = row.widthPercent + "%";
  track.append(segment);
  track.title = milliseconds(row.offset) + " 起 · " + milliseconds(row.duration);
  return track;
}

export function renderRuns(runs, selected, selectedRelease) {
  const menu = byId("run-select");
  const current = runs.find(run => run.id === selected) ??
    runs.find(run => run.edition === selectedRelease) ?? runs[0];
  const label = run => dateLabel(run.started) + " · " + run.edition + " · " + statusNames[run.status];
  menu.replaceChildren(...(runs.length ? runs.map(run => option(run.id, label(run))) : [option("", "暂无运行")]));
  menu.value = current?.id ?? "";
  if (!current) {
    metrics("run-totals", []);
    byId("run-note").textContent = "";
    table("run-timeline", [], [], "准备一次发布即可查看取件收据。");
    return null;
  }
  const result = current.cost ?? costSummary(current.receipts);
  const costly = costByKind(current.receipts).find(group => group.networkBytes > 0);
  metrics("run-totals", [
    ["实际下载", byteSpan(result.networkBytes), costly ? "下载最多 · " + kindLabels[costly.kind] : ""],
    ["跨箱复制", byteSpan(result.copyBytes)],
    ["本箱命中", byteSpan(result.residentBytes)],
    ["运行耗时", current.finished ? milliseconds(current.finished - current.started) : "—"]
  ]);
  byId("run-note").textContent = [statusNames[current.status], current.reason]
    .filter(Boolean).join(" · ");
  const series = receiptTimeline(current);
  const balances = new Map((current.balance ?? []).map(row => [row.asset, row]));
  table("run-timeline", ["文件", "来源", "下载量", "和估算相比", "相对时序"], series.map((point, index) => {
    const row = current.receipts[index];
    const delta = balances.get(row.asset)?.difference;
    return [
      row.asset,
      sourceNames[row.source] + (point.ok ? "" : " · 失败"),
      byteSpan(row.networkBytes),
      byteSpan(delta),
      graphBar(point)
    ];
  }), "此次没有启动资源取件。");
  return current.id;
}

export function renderDifference(records, catalog, selected) {
  const index = catalog.findIndex(row => row.id === selected);
  const previousId = index > 0 ? catalog[index - 1].id : null;
  const previous = records.find(record => record.manifest.id === previousId);
  const next = records.find(record => record.manifest.id === selected);
  if (!previous || !next) {
    metrics("delta-totals", []);
    table("delta-table", [], [], "选择有相邻前版的已登记发布。");
    return;
  }
  const rows = releaseDifference(previous.manifest, next.manifest);
  const totals = summarizeDifference(rows);
  metrics("delta-totals", [
    ["上一版", byteSpan(totals.before)],
    ["选中版", byteSpan(totals.after)],
    ["体积变化", byteSpan(totals.delta)],
    ["原址沿用", byteSpan(totals.stable)]
  ]);
  table("delta-table", ["文件", "变更", "旧版", "新版", "新版章节"], rows.map(row => [
    row.label, statusLabels[row.status], byteSpan(row.oldBytes), byteSpan(row.newBytes),
    row.newOwners.join(" · ") || "—"
  ]), "发布没有文件记录。");
}

export function renderTiming(snapshot) {
  const { navigation, resources, summary } = snapshot;
  metrics("timing-totals", [
    ["文档到达", milliseconds(navigation?.documentMs)],
    ["本页资源", String(summary.count)],
    ["资源传输计数", byteSpan(summary.transfer), "浏览器 Resource Timing"],
    ["经工作线程", String(summary.workerRows)]
  ]);
  table("timing-table", ["资源", "发起者", "耗时", "传输计数", "工作线程"], resources.map(row => [
    namedUrl(row.path), row.initiator, milliseconds(row.duration), byteSpan(row.transfer),
    row.viaWorker ? "经工作线程" : "直接"
  ]), "当前文档还没有资源观测。");
}

export function renderHost(report) {
  if (!report) {
    metrics("host-totals", []);
    table("repeat-table", [], [], "暂时无法读取回环主机账本。");
    return;
  }
  metrics("host-totals", [
    ["完成响应", byteSpan(report.completedBytes), "自本地服务启动"],
    ["中断响应已提交", byteSpan(report.interruptedBytes)],
    ["响应条数", String(report.rows.length)],
    ["重复成功响应", String(report.repeated.length)]
  ]);
  table("repeat-table", ["构建资源", "重复次数", "响应体合计"], report.repeated.map(row => [
    namedUrl(row.url),
    String(row.completed),
    byteSpan(row.bodyBytes)
  ]), "回环主机尚未重复发出同一资源。");
}

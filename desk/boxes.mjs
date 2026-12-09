import { badge, byteSpan, byId, dateLabel, element, metrics, namedUrl, table } from "./dom.mjs";

export function renderBoxes(snapshot, discard) {
  const titles = new Map(snapshot.editions.map(row => [row.manifest.id, row.manifest.title]));
  const ready = new Set(snapshot.editions
    .filter(row => row.decision.open)
    .map(row => row.manifest.id)
  );
  const occupied = snapshot.occupancy.reduce((sum, row) => sum + row.totalBytes, 0);
  const extra = snapshot.duplicated.reduce((sum, row) => sum + row.extra, 0);
  const impact = new Map((snapshot.backupImpact ?? []).map(row => [row.edition, row]));
  const copyRows = snapshot.duplicated.map(row => [
    namedUrl(row.url),
    row.owners.map(id => titles.get(id) ?? id).join(" · "),
    byteSpan(row.bytes),
    byteSpan(row.extra)
  ]);
  metrics("storage-totals", [
    ["资源体积", byteSpan(occupied)],
    ["重复副本", byteSpan(extra)],
    ["离线可开", String(ready.size)]
  ]);
  table("box-table", ["发布箱", "实体占用", "独有文件体积", "清空后可开", "最近写入", "操作"], snapshot.occupancy.map(row => {
    const label = element("div", "box-title");
    label.append(element("strong", "", titles.get(row.edition) ?? row.edition));
    label.append(badge(ready.has(row.edition) ? "可离线打开" : "未就绪",
      ready.has(row.edition) ? "positive" : ""));
    const clear = element("button", "secondary compact", "清空此箱");
    clear.type = "button";
    clear.dataset.discard = row.edition;
    clear.onclick = () => discard(row.edition);
    return [
      label,
      byteSpan(row.totalBytes),
      byteSpan(row.uniqueBytes),
      impact.get(row.edition)?.readyAfter.map(id => titles.get(id) ?? id).join(" · ") || "无",
      dateLabel(row.newest),
      clear
    ];
  }), "此设备没有发布箱。");
  table("copies-table", ["构建资源", "持有发布", "单个副本", "额外体积"], copyRows,
    "暂时没有跨版本箱的同址副本。");
}

export function markBoxesBusy(busy) {
  for (const button of byId("box-table").querySelectorAll("button[data-discard]")) {
    button.disabled = busy;
  }
}

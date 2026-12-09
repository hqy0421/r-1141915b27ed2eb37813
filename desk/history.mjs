import { byteSpan, element, namedUrl, table } from "./dom.mjs";
import { statusNames } from "./preparation.mjs";

export function renderPreparationHistory(overview, editions) {
  const names = new Map(editions.map(row => [row.manifest.id, row.manifest.title]));
  const rows = overview?.editions ?? [];
  table("history-summary", ["发布", "已完成 / 已发起", "最近结果", "累计下载", "累计复制"],
    rows.map(row => [
      names.get(row.edition) ?? row.edition,
      row.completed + " / " + row.runs,
      statusNames[row.lastResult],
      byteSpan(row.networkBytes),
      byteSpan(row.copyBytes)
    ]), "运行结束后在这里汇总每版历史。");
  const repeat = overview?.repeated ?? [];
  table("history-repeat", ["资源", "下载发生在", "重复取件"], repeat.map(row => {
    const rowNames = row.downloads.map(download => names.get(download.edition) ?? download.edition);
    const editions = element("span", "", [...new Set(rowNames)].join(" · "));
    editions.title = row.downloads.length + " 次成功下载";
    return [namedUrl(row.url), editions, byteSpan(row.extraBytes)];
  }), "此设备的收据尚无同址重复成功下载。");
}

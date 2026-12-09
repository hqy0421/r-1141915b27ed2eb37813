import { badge, byId, dateLabel, element, table } from "./dom.mjs";

const kindNames = {
  switch: "交班切换"
};

const resultNames = {
  true: "已交班",
  false: "切换失败"
};

export function renderHandoverBanner(handover, editions) {
  const target = byId("handover-banner");
  const pinned = handover?.pinned;
  if (!pinned) {
    target.hidden = true;
    target.replaceChildren();
    return;
  }
  const record = editions.find(row => row.manifest.id === pinned);
  const title = record?.manifest.title ?? pinned;
  const open = record?.decision.open;
  target.hidden = false;
  target.replaceChildren(
    element("span", "banner-label", "当前交班手册"),
    element("strong", "", title),
    badge(open ? "已固定 · 可离线交班" : "已固定 · 无法交班", open ? "positive" : "warning"),
    element("span", "banner-time", "固定于 " + dateLabel(handover.pinnedAt))
  );
  if (!open) {
    const reason = record?.decision.reason === "incomplete"
      ? "版本箱出现缺项，请重新准备后再交班。"
      : "该版本尚未备妥，无法交班。";
    target.append(element("span", "banner-reason", reason));
  }
}

export function renderHandoverHistory(handover, editions) {
  const names = new Map(editions.map(row => [row.manifest.id, row.manifest.title]));
  const events = handover?.events ?? [];
  table("handover-table", ["时间", "发布", "动作", "结果", "说明"], events.map(event => {
    const detail = event.ok ? "现场将打开此版本" : failureDetail(event);
    return [
      dateLabel(event.started),
      names.get(event.edition) ?? event.edition,
      kindNames[event.kind] ?? event.kind,
      badge(resultNames[String(event.ok)], event.ok ? "positive" : "warning"),
      detail
    ];
  }), "尚无交班切换记录。固定一个已备妥版本后在此留痕。");
}

function failureDetail(event) {
  if (event.reason === "incomplete") {
    return "缺项未交班" + (event.missing.length ? " · " + event.missing.join(", ") : "");
  }
  if (event.reason === "unprepared") return "版本尚未备妥，未改变原固定版";
  return "未改变原固定版";
}

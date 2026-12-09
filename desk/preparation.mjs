import { byId, badge, element, byteSpan, metrics, table, dateLabel, milliseconds } from "./dom.mjs";

export const sourceNames = {
  resident: "本箱命中",
  copy: "跨箱复制",
  network: "网络下载",
  unattempted: "未取件"
};

export const statusNames = {
  complete: "准备完成",
  partial: "准备中断",
  budget: "超出预算",
  running: "尚未结算"
};

export function renderEditions(catalog, snapshot, selected, select) {
  const target = byId("edition-list");
  const records = new Map(snapshot.editions.map(record => [record.manifest.id, record]));
  if (!catalog.length) {
    target.replaceChildren(element("p", "empty", "尚未登记发布。"));
    return;
  }
  target.replaceChildren(...catalog.map(row => {
    const button = element("button", "edition-choice");
    const record = records.get(row.id);
    const ready = record?.decision.open;
    const pinned = snapshot.handover?.pinned === row.id;
    button.type = "button";
    button.dataset.edition = row.id;
    button.setAttribute("aria-pressed", String(selected === row.id));
    const heading = element("strong", "", row.title);
    if (pinned) heading.append(badge("交班固定", "positive"));
    button.append(heading);
    button.append(element("span", "", pinned ? "交班手册固定版" : ready ? "可离线打开" : "待准备"));
    button.onclick = () => select(row.id);
    return button;
  }));
}

export function renderEdition(catalogRow, record, handover) {
  const row = record?.manifest ?? catalogRow;
  byId("selected-title").textContent = row?.title ?? "选择一个发布";
  byId("edition-note").textContent = row?.note ?? "";
  const status = byId("release-state");
  const decision = record?.decision;
  const pinned = handover?.pinned === row?.id;
  if (!decision) {
    status.className = "chip";
    status.textContent = "等候目录";
  } else if (pinned) {
    status.className = "chip positive";
    status.textContent = decision.open ? "交班固定版" : "固定版缺项";
  } else if (decision.open) {
    status.className = "chip positive";
    status.textContent = decision.profile === "illustrated" ? "含图例" : "基础可读";
  } else {
    status.className = "chip warning";
    status.textContent = decision.reason === "incomplete" ? "版本箱有缺项" : "需要准备";
  }
  const pin = byId("pin-release");
  pin.textContent = pinned ? "已是交班固定版" : "固定为交班版";
  const preview = byId("preview-release");
  if (row) {
    preview.href = "/preview/" + row.id + "/";
    preview.setAttribute("aria-disabled", "false");
  } else {
    preview.removeAttribute("href");
    preview.setAttribute("aria-disabled", "true");
  }
  const coverage = decision?.coverage;
  const readyTime = record?.prepared?.at;
  table("coverage-table", ["章节", "正文与站点表", "含图例", "最近准备"], (coverage?.chapters ?? []).map(chapter => [
    chapter.label,
    coverageCell(chapter.base),
    coverageCell(chapter.full),
    dateLabel(readyTime)
  ]), "登记发布后可盘点各章节。");
}

function coverageCell(coverage) {
  if (coverage.ready) return badge("齐备", "positive");
  const node = badge("缺 " + coverage.missing.length + " 项", "warning");
  node.title = coverage.missing.join(", ");
  return node;
}

export function renderPlan(plan, filter) {
  const rows = plan?.items ?? [];
  if (plan) {
    metrics("plan-totals", [
      ["预计下载", byteSpan(plan.networkBytes), plan.allowed ? "" : "超出本次预算"],
      ["跨箱复制", byteSpan(plan.copyBytes)],
      ["本箱已有", byteSpan(plan.residentBytes)],
      ["预计写入", byteSpan(plan.writeBytes)]
    ]);
  } else {
    metrics("plan-totals", []);
  }
  const visible = rows.filter(row => filter === "all" || row.source === filter);
  const estimate = plan?.timing;
  const note = byId("timing-estimate");
  note.hidden = !estimate;
  if (estimate) {
    if (estimate.estimatedItems === 0) {
      note.textContent = "此设备尚无可用于估时的同类取件收据。";
    } else {
      note.textContent = "按近期取件估时 " + milliseconds(estimate.measuredMs) +
        (estimate.unmeasuredItems ? " · 另有 " + estimate.unmeasuredItems + " 个文件缺样本" : "");
    }
  }
  table("plan-table", ["文件", "取件来源", "章节", "文件大小", "累计下载"], visible.map(row => [
    row.asset.label,
    badge(sourceNames[row.source], row.source === "network" ? "accent" : ""),
    row.chapters.length ? row.chapters.join(" · ") : "发布公用",
    byteSpan(row.asset.bytes),
    byteSpan(row.cumulativeNetwork)
  ]), plan ? "没有符合此来源的文件。" : "选择并登记发布后可预估下载。");
}

export function renderProgress(update) {
  byId("progress").hidden = !update;
  if (!update) return;
  const bar = byId("progress-bar");
  bar.max = update.total;
  bar.value = update.done;
  byId("progress-label").textContent =
    update.done + "/" + update.total + " · " + update.asset + (update.ok ? "" : "（未写入）");
}

import { readCatalog } from "../catalog/manifest.mjs";
import { capturePage } from "../analysis/timing.mjs";
import { connectWorker, readJson, workerCall } from "./transport.mjs";
import { byId } from "./dom.mjs";
import { renderEdition, renderEditions, renderPlan, renderProgress, statusNames } from "./preparation.mjs";
import { renderDifference, renderHost, renderRuns, renderTiming } from "./evidence.mjs";
import { markBoxesBusy, renderBoxes } from "./boxes.mjs";
import { renderPreparationHistory } from "./history.mjs";
import { renderHandoverBanner, renderHandoverHistory } from "./handover.mjs";

const tabs = ["preparation", "evidence", "storage"];
const empty = { editions: [], occupancy: [], duplicated: [], runs: [], handover: { pinned: null, pinnedAt: null, events: [] } };
let catalog = [];
let snapshot = empty;
let selected = null;
let runSelected = null;
let plan = null;
let busy = true;
let initialized = false;
let planRevision = 0;
let tab = "preparation";

function tell(text = "", tone = "") {
  const feedback = byId("feedback");
  feedback.textContent = text;
  feedback.className = tone;
  feedback.hidden = !text;
}

function selectedRecord() {
  return snapshot.editions.find(record => record.manifest.id === selected);
}

function pinnedRecord() {
  const pinned = snapshot.handover?.pinned;
  return pinned ? snapshot.editions.find(record => record.manifest.id === pinned) : null;
}

function controls() {
  byId("start-warm").disabled = busy || !plan?.allowed;
  byId("open-release").disabled = busy || !selectedRecord()?.decision.open;
  byId("pin-release").disabled = busy || !selectedRecord()?.decision.open ||
    snapshot.handover?.pinned === selected;
  byId("field-open").disabled = busy || !pinnedRecord()?.decision.open;
  byId("recount").disabled = busy || !initialized;
  markBoxesBusy(busy);
}

function renderSnapshot() {
  renderEditions(catalog, snapshot, selected, select);
  renderEdition(catalog.find(row => row.id === selected), selectedRecord(), snapshot.handover);
  renderBoxes(snapshot, discard);
  runSelected = renderRuns(snapshot.runs, runSelected, selected);
  renderDifference(snapshot.editions, catalog, selected);
  renderPreparationHistory(snapshot.overview, snapshot.editions);
  renderHandoverHistory(snapshot.handover, snapshot.editions);
  renderHandoverBanner(snapshot.handover, snapshot.editions);
  controls();
}

async function refreshPlan() {
  const revision = ++planRevision;
  const edition = selected;
  plan = null;
  renderPlan(plan, byId("source-filter").value);
  controls();
  if (!edition || !selectedRecord()) return;
  try {
    const value = await workerCall({
      action: "plan",
      edition,
      profile: byId("profile").value,
      budget: byId("budget").value
    });
    if (revision !== planRevision) return;
    plan = value;
    renderPlan(plan, byId("source-filter").value);
    controls();
  } catch (error) {
    if (revision === planRevision) tell(error.message, "warning");
  }
}

async function recount() {
  snapshot = await workerCall({ action: "snapshot" });
  renderSnapshot();
  await refreshPlan();
}

function select(id) {
  if (selected === id) return;
  selected = id;
  runSelected = null;
  plan = null;
  tell();
  renderSnapshot();
  refreshPlan();
}

async function operate(work) {
  if (busy) return;
  busy = true;
  controls();
  tell();
  try {
    await work();
  } catch (error) {
    tell(error.message, "warning");
  } finally {
    busy = false;
    controls();
  }
}

async function warm(event) {
  event.preventDefault();
  if (!selected || !plan?.allowed) return;
  const request = { action: "prepare", edition: selected, profile: plan.profile, budget: plan.budget };
  await operate(async () => {
    renderProgress({ edition: selected, done: 0, total: plan.items.length, asset: "正在盘点", ok: true });
    try {
      const run = await workerCall(request, renderProgress);
      runSelected = run.id;
      await recount();
      tell([statusNames[run.status], run.reason].filter(Boolean).join(" · "),
        run.status === "complete" ? "positive" : "warning");
    } finally {
      renderProgress();
    }
  });
}

async function openRelease(edition) {
  if (!edition) return;
  await operate(async () => {
    const decision = await workerCall({ action: "open", edition });
    if (decision.open) location.assign(decision.path);
    else {
      await recount();
      tell("离线入口不可用" + (decision.missing.length ? " · 缺 " + decision.missing.length + " 项" : ""), "warning");
    }
  });
}

async function pinRelease() {
  if (!selected || !selectedRecord()?.decision.open) return;
  await operate(async () => {
    const result = await workerCall({ action: "pin", edition: selected });
    await recount();
    if (result.pinned === selected) {
      tell("已固定「" + selectedRecord().manifest.title + "」为交班手册。重开工作台或离线时都打开这一版。", "positive");
    } else {
      tell("交班切换失败，仍保持原固定版。", "warning");
    }
  });
}

async function openHandover() {
  await operate(async () => {
    const decision = await workerCall({ action: "handover" });
    if (decision.open) {
      location.assign(decision.path);
      return;
    }
    await recount();
    const reason = handoverReason(decision);
    tell(reason, "warning");
  });
}

function handoverReason(decision) {
  if (decision.reason === "unpinned") return "尚未固定交班版本，请在已备妥的发布上点击「固定为交班版」。";
  if (decision.reason === "unregistered") return "固定的交班版已不在本机登记，无法交班。";
  const name = pinnedRecord()?.manifest.title ?? snapshot.handover?.pinned ?? "";
  if (decision.reason === "unprepared") return "固定的交班版「" + name + "」尚未备妥，无法交班。";
  return "固定的交班版「" + name + "」存在缺项，无法交班 · 缺 " +
    (decision.missing.length ? decision.missing.length + " 项" : "");
}

async function discard(edition) {
  const record = snapshot.editions.find(row => row.manifest.id === edition);
  const title = record?.manifest.title ?? edition;
  if (!window.confirm("清空「" + title + "」在此设备上的资源？")) return;
  await operate(async () => {
    await workerCall({ action: "discard", edition });
    await recount();
    tell("已清空「" + title + "」的设备版本箱。", "positive");
  });
}

async function sample() {
  renderTiming(capturePage(performance, location.origin));
  try {
    renderHost(await readJson("/activity.json"));
  } catch {
    renderHost(null);
  }
}

function activateTab(name, focus = false) {
  tab = name;
  for (const id of tabs) {
    const item = byId("tab-" + id);
    item.setAttribute("aria-selected", String(id === name));
    item.tabIndex = id === name ? 0 : -1;
    byId(id).hidden = id !== name;
    if (focus && id === name) item.focus();
  }
  if (name === "evidence") sample();
}

function bind() {
  for (const name of tabs) {
    const button = byId("tab-" + name);
    button.onclick = () => activateTab(name);
    button.onkeydown = event => {
      const direction = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!direction) return;
      event.preventDefault();
      const i = (tabs.indexOf(tab) + direction + tabs.length) % tabs.length;
      activateTab(tabs[i], true);
    };
  }
  byId("prepare-form").onsubmit = warm;
  byId("profile").onchange = refreshPlan;
  byId("budget").oninput = refreshPlan;
  byId("source-filter").onchange = event => renderPlan(plan, event.target.value);
  byId("run-select").onchange = event => {
    runSelected = renderRuns(snapshot.runs, event.target.value, selected);
  };
  byId("open-release").onclick = () => openRelease(selected);
  byId("pin-release").onclick = pinRelease;
  byId("field-open").onclick = openHandover;
  byId("recount").onclick = () => operate(recount);
  byId("resample").onclick = sample;
}

async function initialize() {
  bind();
  activateTab("preparation");
  renderSnapshot();
  try {
    await connectWorker();
    byId("worker-status").textContent = "设备缓存已接管";
    snapshot = await workerCall({ action: "snapshot" });
    try {
      catalog = readCatalog(await readJson("/catalog.json")).editions;
      for (const edition of catalog) {
        try {
          await workerCall({ action: "register", edition: edition.id });
        } catch {
          // 离线或主机暂时不可用时，沿用本机已经登记的该版清单。
        }
      }
    } catch (error) {
      catalog = snapshot.editions.map(record => record.manifest);
      tell(catalog.length ? "主机目录不可用，使用本机已登记的发布。" : error.message, "warning");
    }
    selected = snapshot.handover?.pinned ?? catalog[0]?.id ?? null;
    initialized = true;
    await recount();
  } catch (error) {
    byId("worker-status").textContent = "设备缓存未就绪";
    tell(error.message, "warning");
  } finally {
    busy = false;
    controls();
  }
}

initialize();

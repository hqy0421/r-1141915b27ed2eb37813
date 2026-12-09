import { readCatalog } from "../catalog/manifest.mjs";
import { capturePage } from "../analysis/timing.mjs";
import { connectWorker, readJson, workerCall } from "./transport.mjs";
import { byId } from "./dom.mjs";
import { renderEdition, renderEditions, renderPlan, renderProgress, statusNames } from "./preparation.mjs";
import { renderDifference, renderHost, renderRuns, renderTiming } from "./evidence.mjs";
import { markBoxesBusy, renderBoxes } from "./boxes.mjs";
import { renderPreparationHistory } from "./history.mjs";

const tabs = ["preparation", "evidence", "storage"];
const empty = { editions: [], occupancy: [], duplicated: [], runs: [] };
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

function fieldEdition() {
  return [...catalog].reverse().find(row =>
    snapshot.editions.some(record => record.manifest.id === row.id && record.decision.open)
  )?.id;
}

function controls() {
  byId("start-warm").disabled = busy || !plan?.allowed;
  byId("open-release").disabled = busy || !selectedRecord()?.decision.open;
  byId("field-open").disabled = busy || !fieldEdition();
  byId("recount").disabled = busy || !initialized;
  markBoxesBusy(busy);
}

function renderSnapshot() {
  renderEditions(catalog, snapshot, selected, select);
  renderEdition(catalog.find(row => row.id === selected), selectedRecord());
  renderBoxes(snapshot, discard);
  runSelected = renderRuns(snapshot.runs, runSelected, selected);
  renderDifference(snapshot.editions, catalog, selected);
  renderPreparationHistory(snapshot.overview, snapshot.editions);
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
  byId("field-open").onclick = () => openRelease(fieldEdition());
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
        await workerCall({ action: "register", edition: edition.id });
      }
    } catch (error) {
      catalog = snapshot.editions.map(record => record.manifest);
      tell(catalog.length ? "主机目录不可用，使用本机已登记的发布。" : error.message, "warning");
    }
    selected = catalog[0]?.id ?? null;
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

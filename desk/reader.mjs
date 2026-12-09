const pageSize = 18;
const refs = {
  title: document.querySelector("#edition"),
  mode: document.querySelector("#read-mode"),
  nav: document.querySelector("#chapter-list"),
  content: document.querySelector("#chapter-content")
};
const text = new Intl.NumberFormat("zh-CN");
const base = new URL("./", location.href);
const online = base.pathname.startsWith("/preview/");
let index;
let revision = 0;
let current = null;
let selected = null;
let filter = "";
let district = "";
let page = 0;
let paging;

function node(tag, name, value) {
  const element = document.createElement(tag);
  if (name) element.className = name;
  if (value !== undefined) element.textContent = value;
  return element;
}

function status(message) {
  const notice = node("p", "notice", message);
  notice.role = "status";
  return notice;
}

async function file(name) {
  const response = await fetch(new URL("file/" + name, base), { cache: "no-store" });
  if (!response.ok) throw new Error("该资料暂不可读 (" + response.status + ")");
  return response.json();
}

function showDirectory() {
  refs.nav.replaceChildren(...index.chapters.map(chapter => {
    const link = node("a", "chapter-link");
    link.href = "#" + chapter.id;
    link.append(node("strong", "", chapter.label), node("small", "", chapter.summary));
    if (chapter.id === selected) link.setAttribute("aria-current", "location");
    return link;
  }));
}

function showSections(article, section) {
  article.append(status(section.advisory));
  for (const part of section.sections) {
    const block = node("section", "text-block");
    block.append(node("h3", "", part.heading), node("p", "", part.text));
    article.append(block);
  }
}

function eligibleStations() {
  const query = filter.trim().toLowerCase();
  return current.stations.filter(entry => {
    if (district && entry.district !== district) return false;
    return !query || [
      entry.id, entry.type, entry.note, String(entry.distance)
    ].some(field => field.toLowerCase().includes(query));
  });
}

function stationRow(station) {
  const row = node("tr");
  for (const value of [
    station.id,
    text.format(station.distance) + " m",
    station.district,
    station.type,
    station.note
  ]) row.append(node("td", "", value));
  return row;
}

function pageControls(pageCount) {
  paging.previous.disabled = page === 0;
  paging.next.disabled = page + 1 >= pageCount;
  paging.range.textContent = "第 " + (page + 1) + " / " + pageCount + " 页";
}

function showStations() {
  const stations = eligibleStations();
  const pageCount = Math.max(1, Math.ceil(stations.length / pageSize));
  page = Math.min(pageCount - 1, page);
  const from = page * pageSize;
  const visible = stations.slice(from, from + pageSize);
  paging.rows.replaceChildren(...visible.map(stationRow));
  paging.total.textContent = stations.length
    ? "显示 " + (from + 1) + "–" + (from + visible.length) + " 条，共 " + stations.length + " 条"
    : "没有符合条件的站点";
  pageControls(pageCount);
}

function changePage(delta) {
  page += delta;
  showStations();
  paging.table.scrollIntoView({ block: "nearest" });
}

function stationTools() {
  const tools = node("div", "station-tools");
  const input = node("input");
  input.type = "search";
  input.placeholder = "例如 QY-011";
  input.value = filter;
  input.oninput = () => {
    filter = input.value;
    page = 0;
    showStations();
  };
  const search = node("label", "", "搜索站点");
  search.append(input);
  const districts = node("select");
  const values = ["", ...new Set(current.stations.map(row => row.district))];
  for (const value of values) {
    const option = node("option", "", value || "所有区段");
    option.value = value;
    districts.append(option);
  }
  districts.value = district;
  districts.onchange = () => {
    district = districts.value;
    page = 0;
    showStations();
  };
  const scope = node("label", "", "区段");
  scope.append(districts);
  tools.append(search, scope);
  return tools;
}

function buildStationArea(parent) {
  const area = node("section", "station-area");
  const heading = node("h3", "", "站点表");
  heading.id = "station-heading";
  area.append(heading, stationTools());
  const scroll = node("div", "table-scroll");
  const table = node("table");
  table.setAttribute("aria-labelledby", heading.id);
  const header = node("tr");
  for (const title of ["站点", "里程", "区段", "核对类型", "记录要点"]) {
    const th = node("th", "", title);
    th.scope = "col";
    header.append(th);
  }
  const head = node("thead");
  head.append(header);
  const rows = node("tbody");
  table.append(head, rows);
  scroll.append(table);
  const navigation = node("div", "page-controls");
  const previous = node("button", "", "上一页");
  previous.onclick = () => changePage(-1);
  const next = node("button", "", "下一页");
  next.onclick = () => changePage(1);
  const range = node("span");
  const total = status("");
  navigation.append(previous, range, next);
  area.append(total, scroll, navigation);
  paging = { rows, range, total, previous, next, table };
  parent.append(area);
  showStations();
}

function buildLegend(chapter, target, requestId) {
  const panel = node("section", "illustration");
  const title = node("h3", "", "线路图例");
  const action = node("button", "", "显示图例");
  const detail = status("");
  detail.hidden = true;
  action.onclick = async () => {
    action.disabled = true;
    detail.hidden = false;
    detail.textContent = "正在读图例…";
    const image = new Image();
    image.alt = chapter.label + "区段示意";
    image.src = new URL("file/" + chapter.legend, base);
    try {
      await image.decode();
      if (revision !== requestId) return;
      panel.append(image);
      detail.hidden = true;
      action.remove();
    } catch {
      if (revision !== requestId) return;
      detail.textContent = online ? "图例暂不可读，可以重试。" : "图例未在此设备上准备。";
      action.disabled = false;
    }
  };
  panel.append(title, action, detail);
  target.append(panel);
}

function chapterButton(chapter, direction) {
  const link = node("a", "chapter-next", direction + " · " + chapter.label);
  link.href = "#" + chapter.id;
  return link;
}

function adjacentChapters(chapter) {
  const links = node("nav", "adjacent");
  links.setAttribute("aria-label", "相邻章节");
  const position = index.chapters.indexOf(chapter);
  if (position > 0) links.append(chapterButton(index.chapters[position - 1], "上一章"));
  if (position + 1 < index.chapters.length) links.append(chapterButton(index.chapters[position + 1], "下一章"));
  return links;
}

async function navigateChapter() {
  const requested = location.hash.slice(1);
  const chapter = index.chapters.find(row => row.id === requested) ?? index.chapters[0];
  selected = chapter.id;
  showDirectory();
  const requestId = ++revision;
  refs.content.setAttribute("aria-busy", "true");
  refs.content.replaceChildren(node("h2", "", chapter.label), status("正在读取本章…"));
  try {
    const [article, stationTable] = await Promise.all([file(chapter.article), file(chapter.stations)]);
    if (revision !== requestId) return;
    current = stationTable;
    filter = "";
    district = "";
    page = 0;
    refs.content.replaceChildren(node("h2", "", article.title));
    showSections(refs.content, article);
    buildStationArea(refs.content);
    buildLegend(chapter, refs.content, requestId);
    refs.content.append(adjacentChapters(chapter));
    refs.content.dataset.chapter = chapter.id;
  } catch (error) {
    if (revision !== requestId) return;
    delete refs.content.dataset.chapter;
    const retry = node("button", "", "重试本章");
    retry.onclick = navigateChapter;
    refs.content.replaceChildren(node("h2", "", chapter.label), status(error.message), retry);
  } finally {
    if (revision === requestId) refs.content.setAttribute("aria-busy", "false");
  }
}

async function initialize() {
  refs.mode.textContent = online ? "在线预览" : "设备版本箱";
  try {
    index = await file("index");
    refs.title.textContent = index.title;
    document.title = index.title + " · 现场线路手册";
    window.addEventListener("hashchange", navigateChapter);
    await navigateChapter();
  } catch (error) {
    refs.title.textContent = "无法读取目录";
    const retry = node("button", "", "重试打开");
    retry.onclick = initialize;
    refs.content.replaceChildren(status(error.message), retry);
  }
}

initialize();

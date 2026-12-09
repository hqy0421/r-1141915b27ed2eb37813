const units = ["B", "KiB", "MiB", "GiB"];
const numbers = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const precise = new Intl.NumberFormat("zh-CN");

export const byId = id => document.getElementById(id);

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function bytes(count) {
  if (!Number.isFinite(count)) return "—";
  let value = count;
  let unit = 0;
  while (Math.abs(value) >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return numbers.format(value) + " " + units[unit];
}

export function byteSpan(count) {
  const node = element("span", "number", bytes(count));
  if (Number.isFinite(count)) node.title = precise.format(count) + " 字节";
  return node;
}

export function milliseconds(value) {
  return value === null || !Number.isFinite(value) ? "—" : numbers.format(value) + " ms";
}

export function dateLabel(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  }).format(value);
}

export function describe(parent, label, value, detail) {
  const metric = element("div", "metric");
  metric.append(element("span", "metric-label", label));
  if (value instanceof Node) {
    value.classList.add("metric-value");
    metric.append(value);
  } else {
    metric.append(element("span", "metric-value", value));
  }
  if (detail) metric.append(element("span", "metric-detail", detail));
  parent.append(metric);
}

export function metrics(id, rows) {
  const panel = byId(id);
  panel.replaceChildren();
  for (const row of rows) describe(panel, ...row);
}

export function badge(text, tone = "") {
  return element("span", "chip " + tone, text);
}

export function table(id, headers, rows, empty) {
  const container = byId(id);
  if (!rows.length) {
    container.replaceChildren(element("p", "empty", empty));
    return;
  }
  const grid = element("table");
  const thead = element("thead");
  const headings = element("tr");
  for (const title of headers) {
    const heading = element("th", "", title);
    heading.scope = "col";
    headings.append(heading);
  }
  thead.append(headings);
  const tbody = element("tbody");
  for (const items of rows) {
    const row = element("tr");
    for (const item of items) {
      const cell = element("td");
      cell.append(item ?? "—");
      row.append(cell);
    }
    tbody.append(row);
  }
  grid.append(thead, tbody);
  container.replaceChildren(grid);
}

export function option(value, label) {
  const node = element("option", "", label);
  node.value = value;
  return node;
}

export function namedUrl(path) {
  const node = element("span", "path", path.split("/").at(-1));
  node.title = path;
  return node;
}

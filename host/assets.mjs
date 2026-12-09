import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readManifest } from "../catalog/manifest.mjs";

function digestOf(body) {
  return createHash("sha256").update(body).digest("hex");
}

function extension(type) {
  if (type.startsWith("text/html")) return "html";
  if (type.startsWith("text/css")) return "css";
  if (type.startsWith("text/javascript")) return "mjs";
  if (type.startsWith("image/svg+xml")) return "svg";
  return "json";
}

export const media = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml; charset=utf-8"
};

function json(value) {
  return JSON.stringify(value);
}

function escapeXml(value) {
  return value.replace(/[<&"]/g, char => ({ "<": "&lt;", "&": "&amp;", '"': "&quot;" })[char]);
}

export function buildStationTable(chapter) {
  const stations = [];
  for (const district of chapter.districts) {
    for (let index = 0; index < district.posts; index++) {
      const distance = district.start + index * district.spacing;
      const type = index % 11 === 0 ? "停靠检查" : index % 4 === 0 ? "路口核对" : "沿线记录";
      stations.push({
        id: district.code + "-" + String(index + 1).padStart(3, "0"),
        distance,
        district: district.name,
        type,
        note: type === "停靠检查" ? district.staging : district.note
      });
    }
  }
  return { units: "m", stations };
}

export function buildLegend(chapter) {
  const width = 700;
  const height = 68 + chapter.districts.length * 56;
  const lines = chapter.districts.map((district, index) => {
    const line = 57 + index * 56;
    const marks = [];
    for (let mark = 0; mark < Math.min(40, district.posts); mark++) {
      const x = 235 + 442 * (mark + 1) / Math.min(40, district.posts);
      marks.push('<circle cx="' + x.toFixed(2) + '" cy="' + line + '" r="' +
        (mark % 5 ? "2" : "4") + '" fill="#235a4f"/>');
    }
    return '<text x="28" y="' + (line + 5) + '">' + escapeXml(district.name) +
      '</text><path d="M235 ' + line + ' H687" stroke="#7eae9e"/>' + marks.join("");
  });
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + " " + height +
    '"><title>' + escapeXml(chapter.label) + '图例</title><rect width="100%" height="100%" rx="14" fill="#edf5ef"/>' +
    '<g font-family="sans-serif" font-size="16" fill="#203831">' + lines.join("") + "</g></svg>";
}

export function readerShell() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>现场线路手册</title>
<link rel="stylesheet" href="file/reader-style">
<script type="module" src="file/reader-script"></script>
</head>
<body class="reader">
<header class="reader-mast">
  <div><a href="/">准备工作台</a><p class="eyebrow">现场线路手册</p><h1 id="edition">正在载入目录</h1></div>
  <span class="chip" id="read-mode"></span>
</header>
<main class="reader-grid">
  <aside class="card directory"><h2>章节</h2><nav id="chapter-list" aria-label="手册章节"></nav></aside>
  <article class="card" id="chapter-content" aria-live="polite"><p>正在载入资料…</p></article>
</main>
</body>
</html>`;
}

class EditionBuilder {
  constructor(root, edition) {
    this.root = root;
    this.edition = edition;
    this.assets = [];
    this.bodies = new Map();
  }

  add(id, kind, label, type, content, needs = [], filename = id) {
    const body = Buffer.from(content);
    const digest = digestOf(body);
    const url = "/assets/" + digest + "/" + filename + "." + extension(type);
    this.assets.push({ id, kind, label, type, bytes: body.length, digest, url, needs });
    this.bodies.set(url, body);
  }

  chapter(input) {
    const article = input.id + "-article";
    const stations = input.id + "-stations";
    const legend = input.id + "-legend";
    this.add(stations, "stations", input.label + "站点表", media.json, json(buildStationTable(input)));
    this.add(article, "article", input.label + "正文", media.json, json({
      title: input.label,
      advisory: input.advisory,
      sections: input.sections
    }), [stations]);
    this.add(legend, "legend", input.label + "图例", media.svg, buildLegend(input), [],
      input.legendFilename ?? legend);
    return { id: input.id, label: input.label, summary: input.summary, article, stations, legend };
  }

  async compile(shellSources) {
    this.add("reader-style", "style", "阅读样式", media.css, shellSources.style);
    this.add("reader-script", "script", "阅读程序", media.js, shellSources.script);
    this.add("shell", "shell", "阅读入口", media.html, readerShell(), ["reader-style", "reader-script"]);
    const chapters = this.edition.chapters.map(chapter => this.chapter(chapter));
    this.add("index", "index", "发布目录", media.json, json({
      id: this.edition.id,
      title: this.edition.title,
      note: this.edition.note,
      chapters
    }));
    const manifest = readManifest({
      schema: 1,
      id: this.edition.id,
      title: this.edition.title,
      note: this.edition.note,
      chapters,
      assets: this.assets
    });
    for (const [url, body] of this.bodies) {
      const directory = url.split("/").slice(1, 3);
      await mkdir(join(this.root, ...directory), { recursive: true });
      await writeFile(join(this.root, ...url.split("/").slice(1)), body);
    }
    await writeFile(join(this.root, "releases", manifest.id + ".json"), json(manifest));
    return manifest;
  }
}

export async function compileEditions(root, deskPath, editions) {
  const ids = new Set();
  const shellSources = {
    script: await readFile(join(deskPath, "reader.mjs"), "utf8"),
    style: await readFile(join(deskPath, "reader.css"), "utf8")
  };
  await mkdir(join(root, "releases"), { recursive: true });
  const manifests = [];
  const catalog = { schema: 1, editions: [] };
  for (const edition of editions) {
    if (ids.has(edition.id)) throw new Error("duplicate edition " + edition.id);
    ids.add(edition.id);
    const manifest = await new EditionBuilder(root, edition).compile(shellSources);
    manifests.push(manifest);
    catalog.editions.push({
      id: manifest.id,
      title: manifest.title,
      note: manifest.note,
      chapters: manifest.chapters.map(chapter => chapter.id)
    });
  }
  await writeFile(join(root, "catalog.json"), json(catalog));
  return manifests;
}

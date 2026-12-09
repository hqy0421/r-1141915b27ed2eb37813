const idPattern = /^[a-z][a-z0-9-]{0,63}$/;
const kinds = new Set(["shell", "script", "style", "index", "article", "stations", "legend"]);

export function identifier(value, field) {
  if (typeof value !== "string" || !idPattern.test(value)) {
    throw new Error(field + " must be a release identifier");
  }
  return value;
}

function label(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(field + " has no label");
  }
  return value.trim();
}

function identifiers(values, field) {
  if (!Array.isArray(values)) {
    throw new Error(field + " must be a list");
  }
  const ids = values.map(value => identifier(value, field));
  if (new Set(ids).size !== ids.length) {
    throw new Error(field + " contains duplicates");
  }
  return ids;
}

function uniqueRows(rows, read, field) {
  if (!Array.isArray(rows) || !rows.length) {
    throw new Error("empty " + field);
  }
  const values = rows.map(read);
  const names = new Set(values.map(row => row.id));
  if (names.size !== values.length) {
    throw new Error("duplicate identifier in " + field);
  }
  return values;
}

function readAsset(row) {
  const id = identifier(row.id, "asset");
  if (!kinds.has(row.kind)) {
    throw new Error("unknown asset kind in " + id);
  }
  if (!Number.isSafeInteger(row.bytes) || row.bytes < 1) {
    throw new Error("invalid byte count in " + id);
  }
  if (!/^[a-f0-9]{64}$/.test(row.digest)) {
    throw new Error("missing build digest in " + id);
  }
  const parts = String(row.url).split("/");
  if (parts.length !== 4 || parts[0] || parts[1] !== "assets" ||
      parts[2] !== row.digest || !/^[a-z][a-z0-9.-]+$/.test(parts[3])) {
    throw new Error("invalid build address in " + id);
  }
  return {
    id,
    kind: row.kind,
    label: label(row.label, id),
    url: row.url,
    bytes: row.bytes,
    digest: row.digest,
    type: label(row.type, "content type"),
    needs: identifiers(row.needs, "dependencies of " + id)
  };
}

function readChapter(row) {
  return {
    id: identifier(row.id, "chapter"),
    label: label(row.label, "chapter"),
    summary: label(row.summary, "chapter summary"),
    article: identifier(row.article, "article"),
    stations: identifier(row.stations, "stations"),
    legend: identifier(row.legend, "legend")
  };
}

export function readManifest(input) {
  if (input?.schema !== 1) {
    throw new Error("unsupported release format");
  }
  const assets = uniqueRows(input.assets, readAsset, "assets");
  const chapters = uniqueRows(input.chapters, readChapter, "chapters");
  const byId = new Map(assets.map(asset => [asset.id, asset]));
  const requireAsset = (id, kind) => {
    const asset = byId.get(id);
    if (!asset || (kind && asset.kind !== kind)) {
      throw new Error("missing " + (kind || "dependency") + " " + id);
    }
  };
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) throw new Error("cyclic dependency at " + id);
    if (visited.has(id)) return;
    requireAsset(id);
    visiting.add(id);
    for (const target of byId.get(id).needs) visit(target);
    visiting.delete(id);
    visited.add(id);
  }
  for (const asset of assets) visit(asset.id);
  requireAsset("shell", "shell");
  requireAsset("index", "index");
  for (const chapter of chapters) {
    requireAsset(chapter.article, "article");
    requireAsset(chapter.stations, "stations");
    requireAsset(chapter.legend, "legend");
  }
  if (new Set(assets.map(asset => asset.url)).size !== assets.length) {
    throw new Error("a release assigns one address twice");
  }
  return {
    schema: 1,
    id: identifier(input.id, "edition"),
    title: label(input.title, "edition"),
    note: label(input.note, "release note"),
    assets,
    chapters
  };
}

export function readCatalog(input) {
  if (input?.schema !== 1) throw new Error("unsupported catalog");
  const editions = uniqueRows(input.editions, row => ({
    id: identifier(row.id, "edition"),
    title: label(row.title, "title"),
    note: label(row.note, "note"),
    chapters: identifiers(row.chapters, "chapters")
  }), "editions");
  return { schema: 1, editions };
}

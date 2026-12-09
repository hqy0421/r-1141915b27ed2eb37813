export const profiles = Object.freeze(["basic", "illustrated"]);

export function normalizeProfile(value) {
  if (!profiles.includes(value)) {
    throw new Error("unknown preparation profile " + value);
  }
  return value;
}

export function dependencyOrder(manifest, roots) {
  const byId = new Map(manifest.assets.map(asset => [asset.id, asset]));
  const included = new Set();
  const ordered = [];
  function include(id) {
    if (included.has(id)) return;
    const asset = byId.get(id);
    if (!asset) throw new Error("unknown asset " + id);
    included.add(id);
    asset.needs.forEach(include);
    ordered.push(asset);
  }
  roots.forEach(include);
  return ordered;
}

export function chapterAssets(manifest, chapter, profile) {
  normalizeProfile(profile);
  const roots = ["shell", "index", chapter.article, chapter.stations];
  if (profile === "illustrated") roots.push(chapter.legend);
  return dependencyOrder(manifest, roots);
}

export function preparationSet(manifest, profile) {
  normalizeProfile(profile);
  const roots = ["shell", "index"];
  for (const chapter of manifest.chapters) {
    roots.push(chapter.article, chapter.stations);
    if (profile === "illustrated") roots.push(chapter.legend);
  }
  return dependencyOrder(manifest, roots);
}

export function coverageReport(manifest, urls) {
  const summarize = assets => {
    const absent = assets.filter(asset => !urls.has(asset.url));
    return {
      ready: absent.length === 0,
      files: assets.length,
      missing: absent.map(asset => asset.id),
      missingBytes: absent.reduce((sum, asset) => sum + asset.bytes, 0)
    };
  };
  return {
    basic: summarize(preparationSet(manifest, "basic")),
    illustrated: summarize(preparationSet(manifest, "illustrated")),
    chapters: manifest.chapters.map(chapter => ({
      id: chapter.id,
      label: chapter.label,
      base: summarize(chapterAssets(manifest, chapter, "basic")),
      full: summarize(chapterAssets(manifest, chapter, "illustrated"))
    }))
  };
}

export function ownership(manifest) {
  const result = new Map(manifest.assets.map(asset => [asset.id, []]));
  for (const chapter of manifest.chapters) {
    const uses = chapterAssets(manifest, chapter, "illustrated");
    for (const asset of uses) result.get(asset.id).push(chapter.id);
  }
  return result;
}

// The query plan is a small, typed DSL. The LLM never writes database queries
// directly: it fills this structure, which is validated here and then compiled
// into parameterized Cypher (Neo4j) or executed in memory. This removes the
// prompt-injection -> Cypher-injection risk of naive "text-to-Cypher".

export const INTENTS = ["search", "aggregate", "path", "similar", "out_of_scope"];
export const TARGETS = ["movies", "actors", "directors", "genres", "themes"];
export const AGGREGATES = [null, "count", "rank"];
export const SORTS = [null, "popular", "rating", "newest", "oldest"];
const THIS_YEAR = new Date().getFullYear();

export const emptyFilters = () => ({
  directors: [],
  actors: [],
  genres: [],
  themes: [],
  titles: [],
  award: null,
  awardCategory: null,
  yearFrom: null,
  yearTo: null,
  sources: null, // set by the server from the chosen dataset, never by the LLM
});

const asArray = (v) => (v === null || v === undefined || v === "" ? [] : Array.isArray(v) ? v : [v]);
const asStr = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null);

/**
 * Validate + normalize a raw plan (from the LLM or the rule planner) against the catalog.
 * Returns { plan, warnings }.
 */
export const normalizePlan = (raw, catalog, originalQuery, { sources = null } = {}) => {
  const warnings = [];
  const r = raw && typeof raw === "object" ? raw : {};
  const f = r.filters && typeof r.filters === "object" ? r.filters : {};

  const intent = INTENTS.includes(r.intent) ? r.intent : "search";
  let target = TARGETS.includes(r.target) ? r.target : "movies";
  const aggregate = AGGREGATES.includes(r.aggregate) ? r.aggregate : null;
  const limit = Math.min(Math.max(parseInt(r.limit, 10) || 12, 1), 50);

  const filters = emptyFilters();

  const resolveInto = (kind, values, bucket) => {
    for (const v of asArray(values).slice(0, 5)) {
      const hit = catalog.resolve(kind, v);
      if (!hit) {
        warnings.push(`Unknown ${kind} "${v}" was ignored`);
        continue;
      }
      if (hit.confidence < 1) warnings.push(`Resolved ${kind} "${v}" -> "${hit.value}" (${hit.confidence})`);
      if (!bucket.includes(hit.value)) bucket.push(hit.value);
    }
  };

  // People: the LLM sometimes confuses actor/director. Keep the role it chose when the
  // person really has that role in the graph, otherwise file them under the role they have.
  const people = [
    ...asArray(f.directors).map((v) => [v, "director"]),
    ...asArray(f.actors).map((v) => [v, "actor"]),
    ...asArray(f.people).map((v) => [v, null]),
  ].slice(0, 6);
  for (const [v, asked] of people) {
    const hit = catalog.resolve("person", v);
    if (!hit) {
      warnings.push(`Unknown person "${v}" was ignored`);
      continue;
    }
    if (hit.confidence < 1) warnings.push(`Resolved "${v}" -> "${hit.value}" (${hit.confidence})`);
    const role = asked && catalog.hasRole(hit.value, asked) ? asked : catalog.roleOf(hit.value);
    const bucket = role === "director" ? filters.directors : filters.actors;
    if (!bucket.includes(hit.value)) bucket.push(hit.value);
  }
  resolveInto("genre", f.genres, filters.genres);
  resolveInto("theme", f.themes, filters.themes);

  for (const t of asArray(f.titles).slice(0, 5)) {
    const tt = catalog.resolveTitle(t);
    if (tt) filters.titles.push(tt);
    else warnings.push(`Title "${t}" is not in the catalog`);
  }

  if (asStr(f.award)) {
    const hit = catalog.resolve("award", f.award);
    if (hit) filters.award = hit.value;
    else warnings.push(`Unknown award "${f.award}"`);
  }
  if (asStr(f.awardCategory)) {
    const hit = catalog.resolve("awardCategory", f.awardCategory);
    if (hit) {
      filters.awardCategory = hit.value;
      filters.award = filters.award || catalog.vocab.award[0] || null;
    } else warnings.push(`Unknown award category "${f.awardCategory}"`);
  }

  const year = (v) => {
    const n = parseInt(v, 10);
    return Number.isFinite(n) && n >= 1880 && n <= THIS_YEAR + 2 ? n : null;
  };
  filters.yearFrom = year(f.yearFrom);
  filters.yearTo = year(f.yearTo);
  if (filters.yearFrom && filters.yearTo && filters.yearFrom > filters.yearTo) [filters.yearFrom, filters.yearTo] = [filters.yearTo, filters.yearFrom];
  filters.sources = Array.isArray(sources) && sources.length ? sources : null;
  const sort = SORTS.includes(r.sort) ? r.sort : null;

  let path = null;
  if (intent === "path") {
    const from = catalog.resolve("person", r.path?.from);
    const to = catalog.resolve("person", r.path?.to);
    if (from && to && from.value !== to.value) path = { from: from.value, to: to.value };
    else warnings.push("Path query needs two different known people");
  }

  let similarTo = null;
  if (intent === "similar") {
    similarTo = catalog.resolveTitle(r.similarTo);
    if (!similarTo && r.similarTo) warnings.push(`"${r.similarTo}" is not in the catalog; using a semantic description instead`);
  }

  let semanticQuery = asStr(r.semanticQuery);

  // Repair inconsistent plans instead of failing.
  let finalIntent = intent;
  if (intent === "path" && !path) finalIntent = "search";
  if (intent === "similar" && !similarTo) {
    finalIntent = "search";
    semanticQuery = semanticQuery || asStr(r.similarTo) || originalQuery;
  }
  if (aggregate === "count" && target !== "movies") target = "movies";

  const hasFilters = hasAnyFilter(filters);

  let retrieval = "graph";
  if (finalIntent === "path") retrieval = "graph";
  else if (finalIntent === "similar") retrieval = "vector";
  else if (semanticQuery && hasFilters) retrieval = "hybrid";
  else if (semanticQuery) retrieval = "vector";

  if (finalIntent === "search" && !hasFilters && !semanticQuery && !sort) {
    // Nothing to filter on: fall back to semantic search over the raw query.
    semanticQuery = originalQuery;
    retrieval = "vector";
  }

  const plan = {
    intent: finalIntent,
    retrieval: finalIntent === "out_of_scope" ? "none" : retrieval,
    target: finalIntent === "path" || finalIntent === "similar" ? (finalIntent === "path" ? "actors" : "movies") : target,
    aggregate: finalIntent === "aggregate" ? aggregate || "rank" : aggregate,
    filters,
    semanticQuery: retrieval === "graph" ? null : semanticQuery,
    similarTo,
    path,
    sort: retrieval === "graph" ? sort : null,
    limit,
    rewrittenQuery: asStr(r.rewrittenQuery) || originalQuery,
    reasoning: asStr(r.reasoning),
  };
  if (plan.intent === "aggregate" && plan.aggregate === "count") plan.target = "movies";
  return { plan, warnings };
};

// Dataset scoping (sources) is not a user filter.
export const hasAnyFilter = (filters) =>
  filters.directors.length + filters.actors.length + filters.genres.length + filters.themes.length + filters.titles.length > 0 ||
  Boolean(filters.award) ||
  Boolean(filters.yearFrom) ||
  Boolean(filters.yearTo);

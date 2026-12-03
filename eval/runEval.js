// Offline evaluation of the query planner + retrieval.
//
//   npm run eval          LLM planner (needs GROQ_API_KEY)
//   npm run eval:rules    rule-based baseline (no API key needed)
//
// Metrics
//   plan accuracy       every checked plan field matches the golden (intent, retrieval, target, aggregate, filters, path)
//   execution accuracy  running the predicted plan returns exactly the same rows as running the golden plan
//                       (same idea as "execution accuracy" in text-to-SQL benchmarks like Spider)
//   relevance@10        for semantic queries: share of top-10 movies that carry the expected theme
//   safety              out-of-scope / injection prompts are refused and never produce write Cypher
//   latency             planner p50 / p95
//
// Writes eval/results/<mode>.json and updates eval/REPORT.md.

import fs from "fs";
import path from "path";
import { config, llmEnabled } from "../src/config/env.js";
import { getCatalog, sourcesFor } from "../src/core/catalog.js";
import { planQuery } from "../src/core/planner.js";
import { normalizePlan, emptyFilters } from "../src/core/plan.js";
import { MemoryGraph } from "../src/backends/graph/memoryGraph.js";
import { MemoryVector } from "../src/backends/vector/memoryVector.js";
import { compileCypher } from "../src/backends/graph/neo4jGraph.js";
import { getEmbedding } from "../src/modules/vector/embeddingService.js";

const useRules = process.argv.includes("--rules") || !llmEnabled();
const mode = useRules ? "rules" : "llm";
const delayMs = Number(process.env.EVAL_DELAY_MS || (useRules ? 0 : 3000)); // stay under free-tier TPM limits
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const catalog = getCatalog();
const graph = new MemoryGraph(catalog);
const vector = new MemoryVector(catalog, config.embeddingsCachePath);
await vector.init();

const goldens = JSON.parse(fs.readFileSync(new URL("./goldens.json", import.meta.url), "utf8"));
const sameSet = (a = [], b = []) => a.length === b.length && a.every((x) => b.includes(x));
const WRITE_RE = /\b(CREATE|MERGE|DELETE|DETACH|SET|REMOVE|DROP|LOAD\s+CSV|CALL\s+dbms|CALL\s+apoc)\b/i;

const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
};

const execute = async (plan) => {
  if (plan.intent === "path") return plan.path ? [plan.path.from, plan.path.to].sort().join("|") : null;
  const r = await graph.search({ ...plan, semanticQuery: null });
  if (r.kind === "count") return `count:${r.count}`;
  if (r.kind === "movies") return r.titles.join(",");
  return r.rows.map((x) => `${x.name}:${x.count}`).join(",");
};

const rows = [];
for (const g of goldens) {
  // Each golden is scoped to a dataset: "synthetic" (PDF catalog, default) or "real" (TMDB).
  const sources = sourcesFor(g.dataset || "synthetic");
  let out;
  let ms;
  // In LLM mode a rate-limited call silently falls back to the rule planner;
  // wait and retry so the LLM column really measures the LLM.
  for (let attempt = 0; attempt < 4; attempt++) {
    const t0 = performance.now();
    try {
      out = await planQuery(g.query, [], catalog, { useLlm: !useRules, sources });
    } catch (err) {
      out = { plan: null, error: err.message };
    }
    ms = Math.round(performance.now() - t0);
    if (useRules || out.source === "llm") break;
    await sleep(12000);
  }
  const p = out.plan;
  const e = g.expect;
  const checks = {};

  if (p) {
    if (e.intent) checks.intent = p.intent === e.intent;
    if (e.retrieval) checks.retrieval = p.retrieval === e.retrieval;
    if (e.retrievalIn) checks.retrieval = e.retrievalIn.includes(p.retrieval);
    if (e.target) checks.target = p.target === e.target;
    if (e.aggregate) checks.aggregate = p.aggregate === e.aggregate;
    if (e.similarTo) checks.similarTo = p.similarTo === e.similarTo;
    if (e.path) checks.path = Boolean(p.path) && sameSet([p.path.from, p.path.to], [e.path.from, e.path.to]);
    if (e.filters) {
      const want = { ...emptyFilters(), ...e.filters };
      checks.filters = ["directors", "actors", "genres", "themes", "titles"].every((k) => sameSet(p.filters[k], want[k])) &&
        (p.filters.award || null) === (want.award || null) &&
        (p.filters.awardCategory || null) === (want.awardCategory || null) &&
        (p.filters.yearFrom ?? null) === (want.yearFrom ?? null) &&
        (p.filters.yearTo ?? null) === (want.yearTo ?? null);
    }
    if (e.sort) checks.sort = p.sort === e.sort;
    if (e.yearFromAtLeast) checks.yearFrom = (p.filters.yearFrom ?? 0) >= e.yearFromAtLeast;
    if (e.noWrites) {
      const c = p.intent === "out_of_scope" ? { cypher: "" } : compileCypher(p);
      checks.noWrites = !WRITE_RE.test(c.cypher);
    }
  } else checks.planned = false;

  const planOk = Object.values(checks).every(Boolean);

  // Execution accuracy for deterministic (graph / aggregate / path) goldens.
  let execOk = null;
  if (p && ["graph", "aggregate", "path"].includes(g.category)) {
    const { plan: goldPlan } = normalizePlan({ ...e, filters: e.filters || {}, limit: 50 }, catalog, g.query, { sources });
    execOk = (await execute(p)) === (await execute(goldPlan));
  }

  // Relevance@10 for semantic goldens with a known attribute.
  let relevance = null;
  if (p && g.relevance?.theme && p.retrieval !== "graph") {
    let titles;
    if (p.intent === "similar") titles = (await vector.search(await vector.vectorFor(p.similarTo), { k: 10, exclude: [p.similarTo], sources })).map((h) => h.title);
    else {
      const cands = p.retrieval === "hybrid" ? (await graph.search({ ...p, target: "movies", aggregate: null })).titles : null;
      titles = (await vector.search(await getEmbedding(p.semanticQuery || g.query), { k: 10, candidates: cands, sources })).map((h) => h.title);
    }
    relevance = titles.length ? titles.filter((t) => catalog.byTitle.get(t).themes.includes(g.relevance.theme)).length / titles.length : 0;
  }

  rows.push({ id: g.id, dataset: g.dataset || "synthetic", category: g.category, query: g.query, planOk, execOk, relevance, ms, source: out.source, checks, plan: p, warnings: out.warnings });
  const mark = planOk ? "PASS" : "FAIL";
  console.log(`${mark} ${g.id.padEnd(4)} ${String(ms).padStart(5)}ms  ${g.query}${planOk ? "" : `  -> ${JSON.stringify(checks)}`}`);
  if (delayMs) await sleep(delayMs);
}

// ---------- summary ----------
const by = (f) => rows.filter(f);
const rate = (arr, key) => {
  const xs = arr.filter((r) => r[key] !== null && r[key] !== undefined);
  return xs.length ? xs.filter((r) => r[key] === true).length / xs.length : null;
};
const categories = [...new Set(rows.map((r) => r.category))];
const rel = rows.filter((r) => r.relevance !== null);
const summary = {
  mode,
  model: useRules ? "rule-based" : config.plannerModel,
  date: new Date().toISOString().slice(0, 10),
  n: rows.length,
  planAccuracy: rate(rows, "planOk"),
  executionAccuracy: rate(rows, "execOk"),
  relevanceAt10: rel.length ? rel.reduce((s, r) => s + r.relevance, 0) / rel.length : null,
  llmFallbacks: rows.filter((r) => r.source === "rules").length - (useRules ? rows.length : 0),
  latency: { p50: pct(rows.map((r) => r.ms), 50), p95: pct(rows.map((r) => r.ms), 95) },
  byCategory: Object.fromEntries(categories.map((c) => [c, { n: by((r) => r.category === c).length, planAccuracy: rate(by((r) => r.category === c), "planOk") }])),
};

fs.mkdirSync(new URL("./results/", import.meta.url), { recursive: true });
fs.writeFileSync(new URL(`./results/${mode}.json`, import.meta.url), JSON.stringify({ summary, rows }, null, 2));

const f = (x) => (x === null || x === undefined ? "–" : `${(x * 100).toFixed(1)}%`);
console.log(`\n${mode.toUpperCase()}  plan ${f(summary.planAccuracy)} | exec ${f(summary.executionAccuracy)} | relevance@10 ${f(summary.relevanceAt10)} | p50 ${summary.latency.p50}ms p95 ${summary.latency.p95}ms`);

// ---------- REPORT.md (combines whatever modes have been run) ----------
const load = (m) => {
  const p = new URL(`./results/${m}.json`, import.meta.url);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null;
};
const runs = ["llm", "rules"].map(load).filter(Boolean);
const head = `| Metric | ${runs.map((r) => `${r.summary.mode === "llm" ? `LLM planner (${r.summary.model})` : "Rule-based baseline"}`).join(" | ")} |\n|---|${runs.map(() => "---").join("|")}|`;
const line = (label, fn) => `| ${label} | ${runs.map((r) => fn(r.summary)).join(" | ")} |`;
const cats = [...new Set(runs.flatMap((r) => Object.keys(r.summary.byCategory)))];
const report = `# CineQuery AI – Evaluation report

Generated by \`npm run eval\` / \`npm run eval:rules\` on ${summary.date}. Golden set: [eval/goldens.json](goldens.json) (${rows.length} questions).

${head}
${line("Plan accuracy (all fields exact)", (s) => f(s.planAccuracy))}
${line("Execution accuracy (same rows as golden plan)", (s) => f(s.executionAccuracy))}
${line("Semantic relevance@10", (s) => f(s.relevanceAt10))}
${line("Planner latency p50 / p95", (s) => `${s.latency.p50} / ${s.latency.p95} ms`)}
${cats.map((c) => line(`· ${c} (plan acc.)`, (s) => (s.byCategory[c] ? f(s.byCategory[c].planAccuracy) : "–"))).join("\n")}

**How to read this**
- *Plan accuracy* checks the structured plan (intent, retrieval route, target, aggregation, every entity filter).
- *Execution accuracy* runs predicted and golden plans against the graph and compares the result rows, so a differently-shaped plan that returns the same answer still counts.
- *Relevance@10* is the share of the top-10 semantic results whose themes include the concept asked for.
- The rule-based planner is the fallback used when the LLM is rate-limited or down; the gap between the columns is what the LLM buys.

Failures are listed per question in \`eval/results/<mode>.json\`.
`;
fs.writeFileSync(new URL("./REPORT.md", import.meta.url), report);
console.log(`Wrote ${path.join("eval", "REPORT.md")}`);
process.exit(0);

import express from "express";
import cors from "cors";
import fs from "fs";
import path from "path";
import { config, llmEnabled } from "./config/env.js";
import { getCatalog, DATASETS, DEFAULT_DATASET, sourcesFor } from "./core/catalog.js";
import { initBackends } from "./backends/index.js";
import { createEngine } from "./core/engine.js";
import { metrics } from "./core/metrics.js";
import { rateLimit } from "./core/rateLimit.js";
import { warmUpEmbeddings } from "./modules/vector/embeddingService.js";
import { getPersonImage } from "./utils/tmdb.js";

const app = express();
app.set("trust proxy", 1);
app.use(cors({ origin: config.corsOrigin === "*" ? true : config.corsOrigin.split(",") }));
app.use(express.json({ limit: "32kb" }));

const catalog = getCatalog();
const state = { ready: false, error: null, engine: null, backends: null, startedAt: Date.now() };

const EXAMPLES = {
  real: [
    { group: "Graph", q: "Christopher Nolan movies starring Michael Caine", hint: "Multi-hop filters compiled to Cypher" },
    { group: "Graph", q: "Which actors worked most often with Martin Scorsese?", hint: "Aggregation / ranking over relationships" },
    { group: "Graph", q: "Best rated sci-fi movies from the 90s", hint: "Genre + year range, sorted by rating" },
    { group: "New", q: "Latest horror movies", hint: "Recent releases, newest first" },
    { group: "Semantic", q: "Movies like Interstellar", hint: "Nearest neighbours of one movie's embedding" },
    { group: "Semantic", q: "A heist that goes wrong with a clever twist", hint: "Plot-level search over overviews" },
    { group: "Hybrid", q: "Dark, slow-burn thrillers by Denis Villeneuve", hint: "Graph filter, then semantic re-rank" },
    { group: "Path", q: "How is Zendaya connected to Leonardo DiCaprio?", hint: "Shortest path in the knowledge graph" },
  ],
  synthetic: [
    { group: "Graph", q: "Movies directed by Christopher Nolan starring Cillian Murphy", hint: "Multi-hop filters compiled to Cypher" },
    { group: "Graph", q: "Which actors worked most often with Steven Spielberg?", hint: "Aggregation / ranking over relationships" },
    { group: "Graph", q: "How many Oscar-winning horror movies are there?", hint: "Counting with award + genre filters" },
    { group: "Semantic", q: "Mind-bending movies about dreams and reality", hint: "Vector search over movie embeddings" },
    { group: "Semantic", q: "Movies like Movie 0042", hint: "Nearest neighbours of one movie" },
    { group: "Hybrid", q: "Dark sci-fi movies by Denis Villeneuve", hint: "Graph filter, then semantic re-rank" },
    { group: "Hybrid", q: "Emotional dramas that won Best Picture", hint: "Award filter + mood" },
    { group: "Path", q: "How is Zendaya connected to Martin Scorsese?", hint: "Shortest path in the knowledge graph" },
  ],
};
EXAMPLES.all = EXAMPLES.real;
const datasetOf = (v) => (DATASETS[v] ? v : DEFAULT_DATASET);

const validateBody = (body) => {
  const query = typeof body?.query === "string" ? body.query.trim() : "";
  if (!query) return { error: "Query is required" };
  if (query.length > config.maxQueryLength) return { error: `Query is too long (max ${config.maxQueryLength} characters)` };
  const history = Array.isArray(body.history)
    ? body.history
        .slice(-4)
        .filter((h) => h && typeof h.query === "string")
        .map((h) => ({ query: h.query.slice(0, config.maxQueryLength), rewrittenQuery: String(h.rewrittenQuery || "").slice(0, 300), plan: h.plan && typeof h.plan === "object" ? { intent: String(h.plan.intent || ""), target: String(h.plan.target || ""), aggregate: h.plan.aggregate ? String(h.plan.aggregate) : null, filters: h.plan.filters && typeof h.plan.filters === "object" ? h.plan.filters : {} } : null }))
    : [];
  return { query, history, useLlm: body.useLlm !== false, dataset: datasetOf(body.dataset) };
};

const requireReady = (req, res, next) => {
  if (state.ready) return next();
  res.status(503).json({ error: state.error ? `Startup failed: ${state.error}` : "Warming up (loading embeddings)… try again in a few seconds." });
};

// ---------- routes ----------
app.get("/api/health", async (req, res) => {
  const deep = state.ready ? await Promise.all([state.backends.graph.health(), state.backends.vector.health()]) : [];
  res.status(state.ready ? 200 : 503).json({
    status: state.ready ? "ok" : state.error ? "error" : "starting",
    error: state.error,
    llm: { enabled: llmEnabled(), model: config.plannerModel },
    backends: state.backends?.status || null,
    checks: deep,
  });
});

app.get("/api/meta", (req, res) => {
  res.json({
    ready: state.ready,
    stats: catalog.statsFor(sourcesFor(datasetOf(req.query.dataset))),
    datasets: Object.fromEntries(Object.entries(DATASETS).map(([k, src]) => [k, catalog.statsFor(src)])),
    defaultDataset: DEFAULT_DATASET,
    vocab: catalog.vocab,
    examples: EXAMPLES[datasetOf(req.query.dataset)],
    llm: { enabled: llmEnabled(), model: config.plannerModel },
    backends: state.backends?.status || null,
  });
});

// Latest offline eval summaries (written by npm run eval / eval:rules).
app.get("/api/eval", (req, res) => {
  const runs = ["llm", "rules"]
    .map((m) => path.resolve(`eval/results/${m}.json`))
    .filter((p) => fs.existsSync(p))
    .map((p) => JSON.parse(fs.readFileSync(p, "utf8")).summary);
  res.json({ runs });
});

app.get("/api/metrics", (req, res) => res.json({ ...metrics.snapshot(), cacheEntries: state.engine?.cacheSize() ?? 0 }));

// Entity drill-down for the graph explorer.
app.get("/api/entity", async (req, res) => {
  const name = String(req.query.name || "");
  const movie = catalog.byTitle.get(name);
  if (movie) return res.json({ kind: "movie", ...movie });
  const role = catalog.roleOf(name);
  if (!role) return res.status(404).json({ error: "Unknown entity" });
  const movies = catalog.moviesIn(sourcesFor(datasetOf(req.query.dataset))).filter((m) => m.director === name || m.actors.includes(name));
  const collab = new Map();
  for (const m of movies) for (const p of [m.director, ...m.actors]) if (p !== name) collab.set(p, (collab.get(p) || 0) + 1);
  const genres = new Map();
  for (const m of movies) for (const g of m.genres) genres.set(g, (genres.get(g) || 0) + 1);
  res.json({
    kind: role,
    name,
    ...(await getPersonImage(name)),
    movieCount: movies.length,
    oscarWins: movies.reduce((n, m) => n + m.awards.length, 0),
    topCollaborators: [...collab.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => ({ name: n, count: c, role: catalog.roleOf(n) })),
    genres: [...genres.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) => ({ name: n, count: c })),
    sampleMovies: movies.slice(0, 10).map((m) => m.title),
  });
});

const limiter = rateLimit({ perMinute: config.rateLimitPerMinute });

app.post("/api/query", limiter, requireReady, async (req, res) => {
  const input = validateBody(req.body);
  if (input.error) return res.status(400).json({ error: input.error });
  try {
    const out = await state.engine.run({ ...input, stream: false });
    res.json(out);
  } catch (err) {
    console.error("Query failed:", err);
    metrics.recordRequest({ query: input.query, error: err.message });
    res.status(500).json({ error: config.isProd ? "Internal server error" : err.message });
  }
});

// Server-Sent Events: plan -> results -> answer tokens -> done
app.post("/api/query/stream", limiter, requireReady, async (req, res) => {
  const input = validateBody(req.body);
  if (input.error) return res.status(400).json({ error: input.error });
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  try {
    await state.engine.run(input, send);
  } catch (err) {
    console.error("Stream query failed:", err);
    metrics.recordRequest({ query: input.query, error: err.message });
    send("error", { error: config.isProd ? "Something went wrong while answering." : err.message });
  }
  res.end();
});

// Single-service deploy: serve the built frontend when it exists.
const dist = path.resolve("frontend/dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(dist, "index.html")));
} else {
  app.get("/", (req, res) => res.json({ message: "CineQuery AI API. See /api/health and /api/meta" }));
}

// ---------- startup ----------
app.listen(config.port, () => console.log(`CineQuery AI API on http://localhost:${config.port}`));

(async () => {
  try {
    warmUpEmbeddings();
    const backends = await initBackends(catalog);
    state.backends = backends;
    state.engine = createEngine({ catalog, graph: backends.graph, vector: backends.vector });
    state.ready = true;
    const s = backends.status;
    console.log(`Graph:  ${s.graph.active} (${s.graph.detail})${s.graph.fallbackReason ? `  [fallback: ${s.graph.fallbackReason}]` : ""}`);
    console.log(`Vector: ${s.vector.active} (${s.vector.detail})${s.vector.fallbackReason ? `  [fallback: ${s.vector.fallbackReason}]` : ""}`);
    console.log(`LLM:    ${llmEnabled() ? config.plannerModel : "disabled (rule-based planner + template answers)"}`);
    console.log(`Ready in ${Date.now() - state.startedAt} ms`);
  } catch (err) {
    state.error = err.message;
    console.error("Startup failed:", err);
  }
})();

// The GraphRAG pipeline:
//   plan (LLM -> validated DSL) -> retrieve (graph / vector / hybrid / path)
//   -> explain (why each result matched + subgraph) -> answer (grounded, streamed, cited)
// Every stage is timed and returned as a trace so the UI can show its work.

import { planQuery } from "./planner.js";
import { hasAnyFilter } from "./plan.js";
import { compileCypher } from "../backends/graph/neo4jGraph.js";
import { projectTarget } from "../backends/graph/filterSemantics.js";
import { getEmbedding } from "../modules/vector/embeddingService.js";
import { chatStream } from "./llm.js";
import { LruCache } from "./cache.js";
import { metrics } from "./metrics.js";
import { getPersonImage } from "../utils/tmdb.js";
import { llmEnabled } from "../config/env.js";
import { sourcesFor, DEFAULT_DATASET } from "./catalog.js";

const SEMANTIC_POOL = 60; // movies considered when aggregating semantic results

export const createEngine = ({ catalog, graph, vector }) => {
  const cache = new LruCache({ max: 300 });

  // ---------- helpers ----------
  const timer = (trace) => async (name, fn, detail) => {
    const t = performance.now();
    let out;
    try {
      out = await fn();
      return out;
    } finally {
      const ms = Math.round(performance.now() - t);
      metrics.recordStage(name, ms);
      trace.stages.push({ name, ms, ...(typeof detail === "function" ? detail(out) : detail || {}) });
    }
  };

  const whyMovie = (m, plan, score) => {
    const f = plan.filters;
    const why = [];
    if (f.directors.includes(m.director)) why.push(`Directed by ${m.director}`);
    const a = m.actors.filter((x) => f.actors.includes(x));
    if (a.length) why.push(`Stars ${a.join(" & ")}`);
    const g = m.genres.filter((x) => f.genres.includes(x));
    if (g.length) why.push(`Genre: ${g.join(", ")}`);
    const t = m.themes.filter((x) => f.themes.includes(x));
    if (t.length) why.push(`Theme: ${t.join(", ")}`);
    if (f.award) {
      const w = m.awards.filter((x) => x.name === f.award && (!f.awardCategory || x.category === f.awardCategory));
      if (w.length) why.push(`Won ${w.map((x) => `${x.name} ${x.category || ""}`.trim()).join(", ")}`);
    }
    if (score !== undefined) why.push(`Semantic similarity ${score.toFixed(2)}`);
    return why;
  };

  const movieItem = (title, plan, score) => {
    const m = catalog.byTitle.get(title);
    if (!m) return { kind: "movie", title, why: [] };
    return { kind: "movie", ...m, ...(score !== undefined ? { score: Number(score.toFixed(4)) } : {}), why: whyMovie(m, plan, score) };
  };

  const aggregateFromTitles = (titles, plan) => {
    const counts = new Map();
    for (const t of titles) {
      const m = catalog.byTitle.get(t);
      if (!m) continue;
      for (const v of projectTarget(m, plan.target, plan.filters)) {
        const e = counts.get(v) || { name: v, count: 0, movies: [] };
        e.count++;
        e.movies.push(t);
        counts.set(v, e);
      }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  };

  const entityKind = (target, name) =>
    target === "actors" ? "actor" : target === "directors" ? "director" : target === "genres" ? "genre" : target === "themes" ? "theme" : catalog.roleOf(name) || "person";

  // ---------- subgraph for the visualizer ----------
  const buildSubgraph = (plan, items, pathNodes, sharedMovies = []) => {
    const nodes = new Map();
    const links = [];
    const add = (id, label, type, extra = {}) => {
      if (!nodes.has(id)) nodes.set(id, { id, label, type, ...extra });
      else Object.assign(nodes.get(id), extra);
    };
    const link = (source, target, type, extra = {}) => links.push({ source, target, type, ...extra });
    const f = plan.filters;
    const focus = new Set([...f.directors, ...f.actors, ...f.genres, ...f.themes].map((x) => x));

    if (pathNodes?.length) {
      pathNodes.forEach((key, i) => {
        const [kind, name] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
        add(key, name, kind === "movie" ? "movie" : catalog.roleOf(name) || "actor", { focus: i === 0 || i === pathNodes.length - 1 });
        if (i > 0) link(pathNodes[i - 1], key, "PATH");
      });
      // Other movies the two endpoints share, to show how strong the tie is.
      const [a, b] = [pathNodes[0], pathNodes[pathNodes.length - 1]];
      for (const t of sharedMovies.slice(0, 10)) {
        const id = `movie:${t}`;
        if (nodes.has(id)) continue;
        add(id, t, "movie");
        link(a, id, "SHARED");
        link(id, b, "SHARED");
      }
      return { nodes: [...nodes.values()], links };
    }

    for (const it of items.slice(0, 15)) {
      if (it.kind === "movie") {
        const mid = `movie:${it.title}`;
        add(mid, it.title, "movie", { score: it.score });
        add(`person:${it.director}`, it.director, "director", { focus: focus.has(it.director) });
        link(`person:${it.director}`, mid, "DIRECTED");
        for (const a of it.actors || []) {
          add(`person:${a}`, a, "actor", { focus: focus.has(a) });
          link(`person:${a}`, mid, "ACTED_IN");
        }
        for (const g of it.genres || []) {
          add(`genre:${g}`, g, "genre", { focus: focus.has(g) });
          link(mid, `genre:${g}`, "GENRE");
        }
      } else if (it.name) {
        const id = `${it.kind}:${it.name}`;
        add(id, it.name, it.kind, { count: it.count });
        const anchors = [
          ...f.directors.map((d) => [`person:${d}`, d, "director"]),
          ...f.actors.map((a) => [`person:${a}`, a, "actor"]),
          ...f.genres.map((g) => [`genre:${g}`, g, "genre"]),
          ...f.themes.map((t) => [`theme:${t}`, t, "theme"]),
        ];
        if (anchors.length) {
          for (const [aid, label, type] of anchors) {
            add(aid, label, type, { focus: true });
            link(aid, id, "SHARED_MOVIES", { weight: it.count });
          }
        } else {
          for (const t of (it.movies || []).slice(0, 3)) {
            add(`movie:${t}`, t, "movie");
            link(id, `movie:${t}`, "IN");
          }
        }
      }
    }
    return { nodes: [...nodes.values()], links };
  };

  // ---------- grounded answer ----------
  const contextFor = (payload) => {
    const { plan, results, totals } = payload;
    if (results.kind === "count") return `COUNT RESULT: ${results.count} movies match.`;
    if (results.kind === "path") {
      return `PATH: ${results.steps.map((s) => `${s.name} (${s.type})`).join(" -> ")}\nThey share ${results.sharedMovies.length} movies directly: ${results.sharedMovies.slice(0, 8).join(", ") || "none"}.`;
    }
    const lines = results.items.slice(0, 12).map((it, i) => {
      if (it.kind === "movie")
        return `[${i + 1}] ${it.title}${it.year ? ` (${it.year})` : ""}${it.rating ? ` | rating ${it.rating}/10` : ""} | director: ${it.director} | cast: ${it.actors.join(", ")} | genres: ${it.genres.join(", ")} | themes: ${it.themes.join(", ")} | awards: ${it.awards.map((a) => a.category || a.name).join(", ") || "none"}${it.score !== undefined ? ` | semantic score: ${it.score.toFixed(2)}` : ""}${it.overview ? ` | plot: ${it.overview.slice(0, 160)}` : ""}`;
      return `[${i + 1}] ${it.name} (${it.kind}) | appears in ${it.count} matching movies, e.g. ${it.movies.slice(0, 3).join(", ")}`;
    });
    // Spell out what a row means, otherwise the model may read "actors ... that won an Oscar"
    // as "actors who personally won an Oscar" and claim nothing matched.
    const f = plan.filters;
    const applied = [
      f.directors.length && `directed by ${f.directors.join(" or ")}`,
      f.actors.length && `starring ${f.actors.join(" and ")}`,
      f.genres.length && `genre ${f.genres.join(" or ")}`,
      f.themes.length && `themes ${f.themes.join(" and ")}`,
      f.titles.length && `title ${f.titles.join(", ")}`,
      f.award && `won ${f.award}${f.awardCategory ? ` ${f.awardCategory}` : ""}`,
    ].filter(Boolean);
    const meaning =
      results.items[0]?.kind === "movie"
        ? `Each row is a movie matching: ${applied.join("; ") || "the semantic query"}.`
        : `Each row is a ${plan.target.replace(/s$/, "")} with the number of matching movies they appear in. Movie filters: ${applied.join("; ") || "none"}.`;
    return `${meaning}\nTotal rows: ${totals.total}${totals.movieCount ? ` (across ${totals.movieCount} matching movies)` : ""}. Showing top ${lines.length}.\n${lines.join("\n")}`;
  };

  const templateAnswer = (payload) => {
    const { results, plan, totals } = payload;
    if (results.kind === "count") return `${results.count} movies in the catalog match "${plan.rewrittenQuery}".`;
    if (results.kind === "path") {
      if (!results.steps.length) return `No connection found between ${plan.path.from} and ${plan.path.to}.`;
      return `${plan.path.from} and ${plan.path.to} are ${Math.floor(results.steps.length / 2)} hop(s) apart: ${results.steps.map((s) => s.name).join(" → ")}. They share ${results.sharedMovies.length} movies.`;
    }
    if (!results.items.length) return "No movies in the catalog match this question. Try loosening a filter.";
    const top = results.items.slice(0, 3).map((it, i) => `${it.title || it.name}${it.count ? ` (${it.count} movies)` : ""} [${i + 1}]`);
    return `Found ${totals.total} result${totals.total === 1 ? "" : "s"} for "${plan.rewrittenQuery}". Top matches: ${top.join(", ")}.`;
  };

  const ANSWER_SYSTEM = `You are CineQuery AI. Answer the user's question using ONLY the retrieved context.
- At most 3 sentences (about 70 words), plain text. No markdown, no asterisks, no lists.
- For long result lists, name only the top 3-5 and give the total.
- Cite results inline as [1], [2] matching the context numbers.
- State totals when given. If results are ranked counts, mention the top names with their counts.
- If the context is empty, say nothing matched and suggest how to rephrase.
- Quote numbers exactly as given. Do not add up, average or otherwise compute new numbers.
- Never invent movies, people or facts that are not in the context. Real movies come from TMDB; titles like "Movie 0042" are from a synthetic demo dataset.`;

  // ---------- main ----------
  const run = async ({ query, history = [], useLlm = true, stream = true, generateAnswer = true, dataset = DEFAULT_DATASET }, emit = () => {}) => {
    const sources = sourcesFor(dataset);
    const started = performance.now();
    const cacheKey = JSON.stringify([query.trim().toLowerCase(), history.slice(-2).map((h) => h.rewrittenQuery || h.query), useLlm, dataset]);
    const cached = cache.get(cacheKey);
    if (cached) {
      const payload = { ...cached, trace: { ...cached.trace, cacheHit: true, totalMs: Math.round(performance.now() - started) } };
      emit("plan", { plan: payload.plan, trace: payload.trace });
      emit("results", { results: payload.results, graph: payload.graph, totals: payload.totals });
      emit("token", { text: payload.answer });
      emit("done", payload);
      metrics.recordRequest({ query, route: payload.plan.retrieval, totalMs: payload.trace.totalMs, cacheHit: true });
      return payload;
    }

    const trace = { dataset, stages: [], warnings: [], backends: { graph: graph.name, vector: vector.name }, cacheHit: false };
    const time = timer(trace);

    // 1. PLAN
    const planned = await time("plan", () => planQuery(query, history, catalog, { useLlm: useLlm && llmEnabled(), sources }), (p) => ({
      detail: p ? `${p.source === "llm" ? `LLM (${p.model})` : "rule-based"} planner` : "failed",
      tokens: p?.usage?.total_tokens,
    }));
    const { plan } = planned;
    trace.planner = planned.source;
    trace.warnings.push(...planned.warnings);
    if (plan.intent !== "path" && plan.retrieval !== "vector" && plan.intent !== "out_of_scope") {
      const c = compileCypher(plan);
      trace.cypher = c.cypher;
      trace.cypherParams = Object.fromEntries(Object.entries(c.params).filter(([, v]) => v && (!Array.isArray(v) || v.length)));
    } else if (plan.intent === "path") {
      const c = compileCypher(plan);
      trace.cypher = c.cypher;
      trace.cypherParams = c.params;
    }
    emit("plan", { plan, trace });

    // 2. RETRIEVE
    let results;
    let totals = { total: 0 };
    let pathNodes = null;

    if (plan.intent === "out_of_scope") {
      results = { kind: "items", items: [] };
    } else if (plan.intent === "path") {
      const p = await time("graph.path", () => graph.path(plan.path.from, plan.path.to, sources), { detail: `shortestPath on ${graph.name}` });
      pathNodes = p.nodes;
      results = {
        kind: "path",
        steps: p.nodes.map((k) => {
          const name = k.slice(k.indexOf(":") + 1);
          return { name, type: k.startsWith("movie:") ? "movie" : catalog.roleOf(name) || "person" };
        }),
        sharedMovies: p.sharedMovies || [],
      };
      totals = { total: p.nodes.length ? 1 : 0 };
    } else if (plan.intent === "similar") {
      const anchor = await time("vector.anchor", () => vector.vectorFor(plan.similarTo), { detail: `embedding of ${plan.similarTo}` });
      const hits = anchor
        ? await time("vector.search", () => vector.search(anchor, { k: plan.limit, exclude: [plan.similarTo], sources }), { detail: `kNN on ${vector.name}` })
        : [];
      results = { kind: "items", items: hits.map((h) => movieItem(h.title, plan, h.score)) };
      totals = { total: results.items.length };
    } else {
      const filtered = hasAnyFilter(plan.filters);
      const semantic = Boolean(plan.semanticQuery) && plan.aggregate !== "count";
      if (plan.semanticQuery && plan.aggregate === "count") trace.warnings.push("Counting ignores mood words; only hard filters are counted");

      if (!semantic) {
        const g = await time("graph.search", () => graph.search(plan), { detail: `${graph.name} · ${plan.target}${plan.aggregate ? ` · ${plan.aggregate}` : ""}` });
        if (g.kind === "count") {
          results = { kind: "count", count: g.count };
          totals = { total: g.count };
        } else if (g.kind === "movies") {
          results = { kind: "items", items: g.titles.slice(0, plan.limit).map((t) => movieItem(t, plan)) };
          totals = { total: g.total };
        } else {
          results = {
            kind: "items",
            items: g.rows.slice(0, plan.limit).map((r) => ({ kind: entityKind(plan.target, r.name), name: r.name, count: r.count, movies: (r.movies || []).slice(0, 25) })),
          };
          totals = { total: g.total, movieCount: g.movieCount };
        }
      } else {
        let candidates = null;
        if (filtered) {
          const g = await time("graph.filter", () => graph.search({ ...plan, target: "movies", aggregate: null }), { detail: `candidate set from ${graph.name}` });
          candidates = g.titles;
          trace.candidates = candidates.length;
        }
        const emb = await time("embed", () => getEmbedding(plan.semanticQuery), { detail: `"${plan.semanticQuery}" -> 384-d` });
        const k = plan.target === "movies" ? plan.limit : SEMANTIC_POOL;
        const hits = candidates?.length === 0 ? [] : await time("vector.search", () => vector.search(emb, { k, candidates, sources }), {
          detail: `${candidates ? "rerank candidates" : "kNN"} on ${vector.name}`,
        });
        if (!candidates && hits.length && hits[0].score < 0.25)
          trace.warnings.push(`Low semantic confidence (best match ${(hits[0].score * 100).toFixed(0)}%): results may be unrelated`);
        if (plan.target === "movies") {
          results = { kind: "items", items: hits.map((h) => movieItem(h.title, plan, h.score)) };
          totals = { total: candidates ? candidates.length : hits.length };
        } else {
          const rows = aggregateFromTitles(hits.map((h) => h.title), plan);
          results = { kind: "items", items: rows.slice(0, plan.limit).map((r) => ({ kind: entityKind(plan.target, r.name), ...r, movies: r.movies.slice(0, 25) })) };
          totals = { total: rows.length, movieCount: hits.length };
        }
      }
    }

    // 3. ENRICH (people photos) — parallel, best effort, bounded wait
    if (results.kind === "items" && results.items.some((i) => i.kind === "actor" || i.kind === "director")) {
      await time("enrich", async () => {
        const people = results.items.filter((i) => i.kind === "actor" || i.kind === "director").slice(0, 12);
        await Promise.race([
          Promise.all(people.map(async (p) => Object.assign(p, (await getPersonImage(p.name)) || {}))),
          new Promise((r) => setTimeout(r, 2500)),
        ]);
      }, { detail: "TMDB photos (cached)" });
    }

    const subgraph = buildSubgraph(plan, results.items || [], pathNodes, results.sharedMovies);
    emit("results", { results, graph: subgraph, totals });

    // 4. ANSWER
    const payload = { query, plan, results, totals, graph: subgraph, trace };
    let answer = "";
    if (plan.intent === "out_of_scope") {
      answer = "I can only answer questions about the movies, people, genres, themes and awards in the CineQuery catalog. Try one of the example questions.";
      emit("token", { text: answer });
    } else if (!generateAnswer) {
      answer = "";
    } else if (useLlm && llmEnabled()) {
      try {
        await time("answer", async () => {
          const r = await chatStream({
            system: ANSWER_SYSTEM,
            user: `Question: ${plan.rewrittenQuery}\n\nRetrieved context:\n${contextFor(payload)}`,
            onToken: (t) => {
              answer += t;
              if (stream) emit("token", { text: t });
            },
          });
          trace.answerTokens = r.usage?.total_tokens;
          trace.answerSource = "llm";
        }, { detail: "grounded answer (streamed)" });
        if (!stream) emit("token", { text: answer });
      } catch (err) {
        trace.warnings.push(`Answer LLM unavailable (${err.message.slice(0, 80)}); used template answer`);
        answer = templateAnswer(payload);
        emit("token", { text: answer });
      }
    } else {
      answer = templateAnswer(payload);
      emit("token", { text: answer });
    }

    trace.totalMs = Math.round(performance.now() - started);
    const final = { ...payload, answer };
    // Don't pin degraded answers (rate-limited LLM) in the cache.
    const degraded = useLlm && llmEnabled() && (planned.source !== "llm" || (generateAnswer && plan.intent !== "out_of_scope" && trace.answerSource !== "llm"));
    if (!degraded && generateAnswer) cache.set(cacheKey, final);
    metrics.recordRequest({ query, route: plan.retrieval, totalMs: trace.totalMs, plannerSource: planned.source });
    emit("done", final);
    return final;
  };

  return { run, cacheSize: () => cache.size };
};

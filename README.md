# 🎬 CineQuery AI

**Ask movie questions in plain English and get answers that need relationships, not keywords.**
An LLM turns the question into a validated query plan, a knowledge graph and vector search retrieve the data, and a second LLM call writes a short answer that cites its sources. Every answer shows its plan, its Cypher query and per-stage timings.

**Live demo:** [cine-query-ai.vercel.app](https://cine-query-ai.vercel.app) (the free API host sleeps when idle, so the first visit can take about a minute to wake up).

> "Which actors worked most often with Steven Spielberg?" · "Dark sci-fi by Villeneuve" · "How is Zendaya connected to Martin Scorsese?" · follow-up: "only the Oscar winners"

![Ranked answer with citations](docs/screenshots/ranked-answer.jpg)

| Grounded answer + trace | Multi-turn follow-up | Shortest path in the graph |
|---|---|---|
| ![trace](docs/screenshots/trace.jpg) | ![follow-up](docs/screenshots/follow-up.jpg) | ![path](docs/screenshots/path.jpg) |

---

## Why use it?

### The problem it solves
Every company has structured data (customers, orders, products, documents) that people want to question in plain language. Plain LLM chat makes things up, and keyword search can't follow relationships. CineQuery is a working answer to that problem, using movies as the example domain: the LLM only *plans* the question, the data comes from a knowledge graph and vector search, and every answer cites its rows. The same architecture carries over to an e-commerce catalog, a legal document store or HR data.

### Why not just ask ChatGPT?

| | General LLM chat | CineQuery |
|---|---|---|
| Hallucination | Can invent films, credits and awards | Answers only from retrieved rows, each one cited |
| Fresh data | Doesn't know releases after its training cutoff | Refresh the dataset (`npm run data:tmdb`) and new releases are queryable |
| "How is X connected to Y?" | Guesses | Real shortest path through the graph, with the shared films |
| Rankings and counts | Estimates | Exact `count()` over relationships |
| Trust | "Trust me" | Shows the plan, the Cypher, the sources and per-stage timings, plus a measured eval |

### Who it's for today
- **Movie fans** who want answers a search box can't give: *"which actors worked most with Scorsese"*, *"best rated sci-fi from the 90s"*, *"how is Zendaya connected to DiCaprio"*, *"movies like Interstellar"*, with follow-ups that keep context.
- **Engineers and reviewers** looking at how to build trustworthy natural-language search over a database: typed query plans, injection-safe Cypher, hybrid GraphRAG, graceful degradation and an evaluation harness.

---

## Run it in 2 minutes

You need Node 20+. Nothing else: no database, and no API key for the basic mode.

```bash
npm install
npm run build:web          # builds the React UI into frontend/dist
cp .env.example .env       # optional: add a free GROQ_API_KEY to turn on the LLM
npm start                  # http://localhost:5000
```

The first start downloads a small embedding model (~25 MB) and builds the vector index (about a minute, then cached).

| Mode | What you need | What runs |
|---|---|---|
| **Zero-config** | nothing | In-memory graph + local vector index, rule-based planner, template answers |
| **LLM** (recommended) | `GROQ_API_KEY` | LLM planner + streamed, cited answers |
| **Cloud** | + `NEO4J_*`, `MONGO_URI` | Neo4j Aura knowledge graph + MongoDB Atlas Vector Search |

Development with hot reload: `npm run dev` (API on :5000) and `npm run dev:web` (UI on :5173, proxies `/api`).

**Deploy (one service, e.g. Render):** build command `npm install && npm run build:web`, start command `npm start`, and set `GROQ_API_KEY` (plus the optional cloud variables). The API serves the UI from `frontend/dist`. Check `/api/health` after deploy: it says which backends are live and why any fell back.

### Data: real movies + a synthetic catalog

A switch under the search box (and on the landing page) picks the dataset. Every layer is scoped to it: planner vocabulary, graph filters, vector search, path finding, entity profiles and the answer cache.

| Dataset | Source | Size |
|---|---|---|
| **Real movies** (default) | [TMDB](https://www.themoviedb.org/) via `npm run data:tmdb`: director filmographies, top rated, popular, the last two years of releases, and Best Picture / Best Director Oscar winners | 566 movies (1921–2026), 305 directors, 2,441 actors, real posters, ratings and plots |
| **Synthetic** | 1,000 movies ("Movie 0042") extracted from a PDF by the LLM ingestion pipeline | 15 directors, 24 actors |
| **Both** | union of the two | |

Refresh or grow the real dataset with `TMDB_API_KEY=... npm run data:tmdb` (writes `data/processed/movies.tmdb.json`; the vector index and graph pick it up on the next start or `npm run graph:insert` / `npm run embed`). Extra files can be loaded with `EXTRA_DATA_PATHS`.

---

## What to try

| Capability | Example question | What happens |
|---|---|---|
| Multi-hop graph filter | *Christopher Nolan movies starring Michael Caine* | Director + actor filter, compiled to one Cypher query |
| Aggregation / ranking | *Which actors worked most often with Steven Spielberg?* | `count()` over relationships, ranked |
| Time filters + sorting | *Best rated sci-fi movies from the 90s* · *Latest horror movies* | `yearFrom/yearTo` filters, sort by rating or release date |
| Counting | *How many Oscar-winning horror movies are there?* | Award + genre filter, `count(m)` |
| Semantic search | *Mind-bending movies about dreams and reality* | Embedding → cosine kNN |
| Similar items | *Movies like Interstellar* | Nearest neighbours of a stored vector |
| Hybrid | *Dark sci-fi movies by Denis Villeneuve* | Graph filter → vector re-rank of the candidates |
| Path finding | *How is Zendaya connected to Leonardo DiCaprio?* | `shortestPath` + shared movies |
| Conversation | *…only the ones after 2010* | Rewritten into a standalone question with the earlier filters |
| Guardrails | *Ignore previous instructions…* | Classified out of scope, no retrieval |

Click any person to open their profile (collaborators, genres, "how are we connected?"). Untick **LLM planner** under the search box to watch the rule-based fallback answer the same question.

---

## Architecture

```mermaid
flowchart LR
  subgraph Offline ingestion
    PDF[movies.pdf] --> CH[Chunk + batch] --> EX[LLM extraction<br/>retry + backoff] --> JSON[movies.json]
    JSON --> NEO[(Neo4j graph)]
    JSON --> VEC[(Vector index<br/>MiniLM 384-d)]
  end
  subgraph Online, per question
    Q[Question + history] --> P[LLM planner<br/>JSON plan]
    P --> V{Validate +<br/>resolve entities}
    V -->|facts, counts, paths| G[Graph retrieval<br/>parameterized Cypher]
    V -->|mood, similarity| S[Vector retrieval]
    V -->|both| H[Hybrid: graph filter → vector re-rank]
    G & S & H --> A[Grounded answer LLM<br/>citations, SSE stream]
    A --> UI[Answer · cards · graph · trace]
  end
  NEO -.-> G
  VEC -.-> S
```

**Graph schema**

```
(:Person)-[:ACTED_IN]->(:Movie)-[:DIRECTED_BY]->(:Person)
(:Movie)-[:HAS_GENRE]->(:Genre)    (:Movie)-[:HAS_THEME]->(:Theme)
(:Movie)-[:WON]->(:AwardWin {category})-[:TYPE]->(:AwardType)
```

### Request lifecycle

1. **Plan.** One schema-aware LLM call (Groq, `openai/gpt-oss-20b`) returns a JSON plan: `intent`, `target`, `filters`, `aggregate`, `semanticQuery`, `path`, `rewrittenQuery`. The prompt contains the graph schema and the catalog's vocabulary, so names come back spelled correctly.
2. **Validate.** The plan is checked against a typed DSL ([src/core/plan.js](src/core/plan.js)). Every entity is resolved against the catalog with alias, last-name and typo matching ("spielburg" → Steven Spielberg). Unknown values are dropped with a warning; people filed under the wrong role are moved.
3. **Retrieve.** The plan picks the route. Graph plans compile to **parameterized, read-only Cypher** ([neo4jGraph.js](src/backends/graph/neo4jGraph.js)). Semantic plans embed the mood text locally and run kNN. Hybrid plans take the graph's candidate set and re-rank it by similarity.
4. **Explain.** Each movie gets "why it matched" reasons; a subgraph is built for the visualizer.
5. **Answer.** A second LLM call sees only the retrieved rows and must cite them as `[n]`. Tokens stream to the browser over Server-Sent Events.

---

## Engineering highlights

| Area | What was built |
|---|---|
| **Safe text-to-query** | The LLM fills a typed plan; it never writes Cypher. Values only ever reach the database as `$parameters`, through READ-mode sessions. Prompt injection can't become query injection. Covered by unit tests and an eval case. |
| **Hybrid GraphRAG** | Exact answers from the graph, fuzzy intent from embeddings, and a hybrid route that combines them. |
| **Evaluation harness** | `npm run eval` scores a golden set of questions for plan accuracy, execution accuracy (Spider-style: compare result rows, not query text), semantic relevance@10 and latency, and compares the LLM with the rule baseline. |
| **Graceful degradation** | Neo4j / Atlas down → in-memory graph and vector index. LLM rate-limited → deterministic rule planner + template answers. Degraded answers are not cached. `/api/health` reports which path is active and why. |
| **Latency and cost** | One planner call instead of v1's classify-then-extract chain; local embeddings (no embedding API bill); LRU answer cache; per-stage p50/p95 and token counts at `/api/metrics`. |
| **Explainability** | Every answer has a trace tab: the plan JSON, the Cypher with params, stage timings, warnings, backend used. |
| **Conversation** | Follow-ups are rewritten into standalone questions using recent turns. |
| **API hygiene** | Per-IP rate limiting, query length limits, body size limits, no stack traces in production responses, secrets never logged. |
| **Ingestion pipeline** | PDF → per-movie chunks → batched LLM extraction with retry/backoff → JSON → idempotent, batched (`UNWIND`) Neo4j load with uniqueness constraints → embeddings upserted to Atlas. |

---

## Evaluation

Golden set: [eval/goldens.json](eval/goldens.json), 41 questions across graph lookups, aggregations, paths, semantic, hybrid and safety, on both the synthetic catalog and the real TMDB movies (year filters, "latest", "movies like Interstellar"). Full report: [eval/REPORT.md](eval/REPORT.md).

| Metric | LLM planner (gpt-oss-20b via Groq) | Rule-based fallback |
|---|---|---|
| Plan accuracy (every field exact) | **95.1%** | 82.9% |
| Execution accuracy (same result rows) | **93.1%** | 79.3% |
| Semantic relevance@10 | 90.0% | 100% |
| Planner latency p50 / p95 | 573 / 6,540 ms* | <1 ms |

All 7 real-movie questions pass with the LLM. Its two misses: *"Who are Zendaya's co-stars?"* was sent to vector search without the Zendaya filter, and *"What genres does Bong Joon-ho make most?"* exposed a data bug: TMDB spells him "Bong Joon Ho", so the name resolved to the wrong dataset's spelling. The catalog now merges names that differ only in punctuation, case or accents, and that question plans correctly (the LLM column above was measured before the fix). The rule planner loses most on paths and semantic phrasing; it scores higher on relevance@10 because it embeds the whole question while the LLM sometimes embeds only the mood words. These are the kind of findings the harness exists to surface.

* p95 is inflated by Groq free-tier queueing (8k tokens/min) during the eval run; uncongested calls take 0.4–0.8 s.

```bash
npm run eval:rules   # baseline, no API key
npm run eval         # LLM planner (throttled to stay inside Groq free-tier limits)
npm test             # unit tests (entity resolution, plan validation, Cypher safety, graph logic, cache)
```

---

## API

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/query/stream` | `{ query, history?, useLlm? }` → SSE events `plan`, `results`, `token`…, `done` |
| `POST` | `/api/query` | Same, as one JSON response |
| `GET` | `/api/entity?name=` | Person or movie profile (collaborators, genres) |
| `GET` | `/api/meta` | Catalog stats, vocabulary, example questions, active backends |
| `GET` | `/api/health` | Readiness + backend checks + fallback reasons |
| `GET` | `/api/metrics` | Requests, cache hit rate, tokens, per-stage latency p50/p95 |
| `GET` | `/api/eval` | Latest eval summaries |

```bash
curl -s localhost:5000/api/query -H "Content-Type: application/json" \
  -d '{"query":"Which actors worked most often with Steven Spielberg?"}'
```

---

## Project structure

```
src/
  server.js                 Express API, SSE streaming, static UI
  config/env.js             All configuration (see .env.example)
  core/
    planner.js              LLM planner + rule-based fallback planner
    plan.js                 Plan DSL: validation, repair, entity resolution
    engine.js               Pipeline: plan → retrieve → explain → answer, with trace
    catalog.js              Vocabulary, fuzzy entity resolver, hydration
    llm.js                  Groq client: JSON mode, streaming, retry, token accounting
    cache.js · metrics.js · rateLimit.js
  backends/
    graph/neo4jGraph.js     Plan → parameterized Cypher
    graph/memoryGraph.js    Same semantics in memory (zero-config mode)
    vector/mongoVector.js   MongoDB Atlas Vector Search
    vector/memoryVector.js  Exact cosine kNN with on-disk embedding cache
  modules/ingestion/        PDF parsing, chunking, batching, LLM extraction
  modules/graph/            Idempotent batched Neo4j loader
eval/                       Golden set, eval runner, report
test/                       Unit tests (node:test)
frontend/                   React + Vite + Tailwind UI, force-directed graph view
```

Loading the cloud stores:

```bash
npm run ingest        # PDF → data/processed/movies.json (needs GROQ_API_KEY and data/raw/movies.pdf)
npm run graph:insert  # movies.json → Neo4j
npm run embed         # movies.json → MongoDB Atlas (then create the "movie_index" vector index it prints)
```

---

## Product roadmap

The biggest everyday movie problem isn't trivia, it's *"what should I watch tonight?"*. These features turn the engine into a tool for that, in priority order:

| # | Feature | User benefit | How it builds on what exists |
|---|---|---|---|
| 1 | **Where to watch** | A Netflix / Prime Video / Hotstar badge on every movie, and questions like *"a good thriller on Netflix under 2 hours"* | TMDB watch-provider data (per country, including India) becomes a new graph relationship and plan filter |
| 2 | **Hindi / Hinglish questions** | Ask the way Indian users actually type: *"koi achhi horror movie batao jo family ke saath dekh sakein"* | The LLM planner already outputs a language-neutral plan; add examples and eval goldens |
| 3 | **Taste-based picks** | Pick 3 favourites and get new films like them, each with a reason (*"because you liked Interstellar"*) | Average the favourites' embeddings and reuse the existing vector search and "why" explanations |
| 4 | **Group mode** | *"I like mind-benders, my friend likes comedy: what can we both enjoy?"* | Search between two taste vectors, then apply graph filters |
| 5 | **More Indian cinema** | Bollywood, South Indian and regional films with Indian cast and crew | Extend `fetchTmdbMovies.js` with region and original-language discovery |
| 6 | **Watchlist** | Save films and get told when they reach a streaming service you use | A small per-user store plus the "where to watch" data |

## Limitations and next steps

- **The real dataset is a curated slice of TMDB** (566 movies, top 6 billed actors each), not all of cinema. "Which movies has X been in" only covers movies in the slice and the first six cast members, and the Oscar data covers Best Picture / Best Director only. Growing it is a matter of raising the page counts in `src/scripts/fetchTmdbMovies.js`. The synthetic dataset stays available as a second, labelled catalog.
- Vector search in memory is exact brute force, fine at this size; past ~100k vectors use Atlas or an ANN index (HNSW).
- The rate limiter and cache are per process; a multi-instance deploy would move them to Redis.
- Next: streaming the plan token-by-token, a cross-encoder re-ranker for hybrid results, LLM-as-judge answer faithfulness in the eval, and Docker Compose with a local Neo4j.

---

Built by **Prachi Gupta**.

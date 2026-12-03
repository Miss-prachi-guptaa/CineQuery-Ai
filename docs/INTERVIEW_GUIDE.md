# CineQuery AI · interview guide

How to demo the project in five minutes and answer the questions AI-engineering interviewers usually ask.

## 30-second pitch

> CineQuery is a GraphRAG search engine. Plain vector RAG can't answer "which actors worked most with Spielberg?" because that's a relationship and an aggregation, not a similar paragraph. I extract structured data from an unstructured PDF with an LLM, load it into a Neo4j knowledge graph and a vector index, and at query time an LLM plans the question into a typed JSON plan. The server validates the plan and compiles it into parameterized Cypher, vector search or both, then a second LLM call writes a cited answer from the retrieved rows only. I measure it with an eval harness: plan accuracy, execution accuracy and relevance, LLM vs a rule-based baseline.

## 5-minute demo script

1. **Home page** (20 s): the four steps and the example questions explain the product.
2. **"Which actors worked most often with Steven Spielberg?"** (60 s): ranked answer with citations. Click a citation → it jumps to the source card. Open **How it was answered**: plan JSON, the Cypher with `$parameters`, stage timings and token count.
3. **Follow-up "only the Oscar winners"** (30 s): the chip "understood as…" shows the rewritten standalone question.
4. **"Dark sci-fi movies by Denis Villeneuve"** (45 s): Hybrid route: the graph produces candidates, embeddings re-rank them. Point at the trace: `graph.filter` then `vector.search`.
5. **"How is Zendaya connected to Martin Scorsese?"** (30 s): shortest path + Graph tab.
6. **Untick "LLM planner"** and ask again (30 s): the rule-based fallback still answers. Explain graceful degradation.
7. **How it works → Evaluation table** and **Metrics** (45 s): numbers, not vibes.
8. **Injection attempt** "movies directed by Robert'}) DETACH DELETE n //" (20 s): the entity is resolved or dropped; the Cypher never contains user text.

## Questions you will probably get

**Why a graph and not just a vector database?**
Vectors find *similar* text. Questions with joins, counts, rankings or paths ("actors in Nolan films who also won an Oscar") need exact relationships. The graph answers those deterministically; vectors handle fuzzy intent. Hybrid uses the graph as a hard filter and vectors to rank inside it.

**Why not let the LLM write Cypher directly (text-to-Cypher)?**
Three reasons: safety (a prompt injection becomes a query injection), reliability (LLMs hallucinate labels and properties), and testability. A small typed plan is easy to validate, repair and unit-test, and the compiler guarantees read-only, parameterized queries. The trade-off is expressiveness: questions outside the DSL fall back to semantic search. Extending the DSL is a code change, which I consider a feature.

**How do you know it works?**
`npm run eval` on 34 golden questions. *Plan accuracy* checks every field of the plan. *Execution accuracy* runs predicted and golden plans and compares result rows, like Spider's text-to-SQL metric, so equivalent plans still pass. *Relevance@10* checks semantic results. I report the LLM next to a rule-based baseline so the LLM's value is measured. Unit tests cover entity resolution, plan validation, Cypher safety and graph semantics.

**What happens when the LLM or a database is down?**
At startup each cloud store is tried with a timeout; on failure the API uses an in-memory graph and vector index with identical semantics. At query time an LLM failure or rate limit falls back to a deterministic planner and template answer. The trace and `/api/health` say which path ran, and degraded answers are not cached.

**How do you limit hallucination?**
The answer model only sees retrieved rows, must cite them as [n], and is told not to compute new numbers. Entities in the plan are resolved against the catalog, so the system can't search for a person who doesn't exist. Low-similarity semantic results get a warning.

**Latency and cost?**
One planner call (v1 used two sequential calls), local MiniLM embeddings (no embedding API), an LRU cache, and streaming so the first words appear quickly. `/api/metrics` shows per-stage p50/p95 and tokens.

**How would you scale it?**
Neo4j and Atlas are already supported backends. Move the cache and rate limiter to Redis, use an ANN index past ~100k vectors, batch embedding in a queue for ingestion, and add a cross-encoder re-ranker for hybrid results.

**What would you do next?**
Real dataset (TMDB dump), LLM-as-judge faithfulness scoring in the eval, cross-encoder re-ranking, Docker Compose with local Neo4j, and CI that runs tests plus the rule-based eval on every PR.

**Weaknesses to own up front**
The default dataset is real: 566 TMDB movies (1921–2026, including releases from the last two years) with posters, ratings, plots and Oscar data, built by `npm run data:tmdb`. The original synthetic PDF catalog is still there behind a dataset switch, which is a good story: the same pipeline runs on both, and every layer (planner vocabulary, Cypher, vector search, paths, cache) is scoped by a `sources` filter the LLM can't touch. Be upfront that it's a curated slice with the top 6 billed actors per film, not all of cinema.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createCatalog } from "../src/core/catalog.js";
import { normalizePlan } from "../src/core/plan.js";
import { rulePlan } from "../src/core/planner.js";
import { MemoryGraph } from "../src/backends/graph/memoryGraph.js";
import { compileCypher } from "../src/backends/graph/neo4jGraph.js";
import { LruCache } from "../src/core/cache.js";

const MOVIES = [
  { title: "Movie 0001", director: "Christopher Nolan", actors: ["Cillian Murphy", "Tom Hardy"], genre: ["Sci-Fi"], themes: ["Time", "Memory"], awards: [{ name: "Oscar", category: "Best Director" }] },
  { title: "Movie 0002", director: "Christopher Nolan", actors: ["Christian Bale", "Tom Hardy"], genre: ["Action"], themes: ["Power"], awards: [] },
  { title: "Movie 0003", director: "Greta Gerwig", actors: ["Emma Stone", "Cillian Murphy"], genre: ["Romance"], themes: ["Love"], awards: ["Oscar (Best Picture)"] },
  { title: "Movie 0004", director: "Steven Spielberg", actors: ["Zendaya", "Emma Stone"], genre: ["Sci-Fi", "Adventure"], themes: ["Time"], awards: [] },
];
const catalog = createCatalog(MOVIES);
const graph = new MemoryGraph(catalog);
const plan = (raw, q = "q") => normalizePlan(raw, catalog, q).plan;

test("entity resolution handles last names, typos, aliases and title formats", () => {
  assert.equal(catalog.resolve("person", "nolan").value, "Christopher Nolan");
  assert.equal(catalog.resolve("person", "Steven Spielburg").value, "Steven Spielberg");
  assert.equal(catalog.resolve("genre", "science fiction").value, "Sci-Fi");
  assert.equal(catalog.resolve("person", "Keanu Reeves"), null);
  assert.equal(catalog.resolveTitle("movie 3"), "Movie 0003");
});

test("legacy string awards are normalized", () => {
  assert.deepEqual(catalog.byTitle.get("Movie 0003").awards, [{ name: "Oscar", category: "Best Picture" }]);
});

test("plan validation files people under their real graph role", () => {
  const p = plan({ intent: "search", target: "movies", filters: { actors: ["Christopher Nolan"], directors: ["Tom Hardy"] } });
  assert.deepEqual(p.filters.directors, ["Christopher Nolan"]);
  assert.deepEqual(p.filters.actors, ["Tom Hardy"]);
  assert.equal(p.retrieval, "graph");
});

test("unknown entities are dropped with a warning, never passed through", () => {
  const { plan: p, warnings } = normalizePlan({ intent: "search", filters: { directors: ["Robert'}) DETACH DELETE n //"] } }, catalog, "x");
  assert.equal(p.filters.directors.length, 0);
  assert.ok(warnings.some((w) => w.includes("ignored")));
});

test("filters + mood words route to hybrid retrieval", () => {
  const p = plan({ intent: "search", target: "movies", filters: { directors: ["Christopher Nolan"] }, semanticQuery: "dark" });
  assert.equal(p.retrieval, "hybrid");
});

test("invalid path plans are repaired instead of failing", () => {
  const p = plan({ intent: "path", path: { from: "Zendaya", to: "Nobody" } });
  assert.equal(p.intent, "search");
});

test("graph search: actors are AND-ed, genres are OR-ed", async () => {
  const a = await graph.search(plan({ target: "movies", filters: { actors: ["Tom Hardy", "Cillian Murphy"] } }));
  assert.deepEqual(a.titles, ["Movie 0001"]);
  const g = await graph.search(plan({ target: "movies", filters: { genres: ["Romance", "Action"] } }));
  assert.deepEqual(g.titles.sort(), ["Movie 0002", "Movie 0003"]);
});

test("graph aggregation ranks co-stars and excludes the anchor person", async () => {
  const r = await graph.search(plan({ intent: "aggregate", aggregate: "rank", target: "actors", filters: { actors: ["Cillian Murphy"] } }));
  assert.deepEqual(r.rows.map((x) => [x.name, x.count]), [["Emma Stone", 1], ["Tom Hardy", 1]]);
});

test("award category filter", async () => {
  const r = await graph.search(plan({ intent: "aggregate", aggregate: "count", filters: { award: "Oscar", awardCategory: "Best Picture" } }));
  assert.equal(r.count, 1);
});

test("shortest path between two people", async () => {
  const r = await graph.path("Zendaya", "Christopher Nolan");
  assert.equal(r.nodes[0], "person:Zendaya");
  assert.equal(r.nodes.at(-1), "person:Christopher Nolan");
  // Zendaya -> Movie 0004 -> Emma Stone -> Movie 0003 -> Cillian Murphy -> Movie 0001 -> Nolan
  assert.equal(r.nodes.length, 7);
});

test("compiled Cypher is parameterized and read-only", () => {
  const p = plan({ target: "actors", intent: "aggregate", aggregate: "rank", filters: { directors: ["Christopher Nolan"], genres: ["Sci-Fi"], award: "Oscar" } });
  const { cypher, params } = compileCypher(p);
  assert.ok(!cypher.includes("Christopher Nolan"), "values must be parameters, not inlined");
  assert.ok(!/\b(CREATE|MERGE|DELETE|SET|REMOVE|DROP)\b/.test(cypher));
  assert.deepEqual(params.directors, ["Christopher Nolan"]);
});

test("rule planner: counting, ranking, path, out-of-scope", () => {
  assert.equal(plan(rulePlan("how many sci-fi movies", [], catalog)).aggregate, "count");
  const r = plan(rulePlan("which actors worked most with nolan", [], catalog));
  assert.equal(r.target, "actors");
  assert.equal(r.aggregate, "rank");
  const p = plan(rulePlan("how is Zendaya connected to Nolan", [], catalog));
  assert.deepEqual(p.path, { from: "Zendaya", to: "Christopher Nolan" });
  assert.equal(plan(rulePlan("what is the capital of France", [], catalog)).intent, "out_of_scope");
});

test("rule planner carries filters into follow-up questions", () => {
  const first = plan(rulePlan("movies by nolan", [], catalog));
  const follow = plan(rulePlan("what about those with Tom Hardy", [{ query: "movies by nolan", plan: first }], catalog));
  assert.deepEqual(follow.filters.directors, ["Christopher Nolan"]);
  assert.deepEqual(follow.filters.actors, ["Tom Hardy"]);
});

test("LRU cache evicts the least recently used entry", () => {
  const c = new LruCache({ max: 2 });
  c.set("a", 1);
  c.set("b", 2);
  c.get("a");
  c.set("c", 3);
  assert.equal(c.get("b"), undefined);
  assert.equal(c.get("a"), 1);
});

// ---------- real data: years, datasets, sorting ----------
const MIXED = [
  { title: "Old Classic", source: "tmdb", year: 1994, rating: 8.9, votes: 900, director: "Christopher Nolan", actors: ["Tom Hardy"], genre: ["Sci-Fi"], themes: ["Time"], awards: [] },
  { title: "New Release", source: "tmdb", year: 2025, rating: 7.1, votes: 300, director: "Christopher Nolan", actors: ["Tom Hardy"], genre: ["Sci-Fi"], themes: ["Time"], awards: [] },
  { title: "Movie 0099", director: "Christopher Nolan", actors: ["Tom Hardy"], genre: ["Sci-Fi"], themes: ["Time"], awards: [] },
];
const mixed = createCatalog(MIXED);
const mixedGraph = new MemoryGraph(mixed);
const mplan = (raw, sources) => normalizePlan(raw, mixed, "q", { sources }).plan;

test("dataset scoping keeps synthetic and real movies apart", async () => {
  const real = await mixedGraph.search(mplan({ intent: "search", target: "movies", filters: { directors: ["Christopher Nolan"] } }, ["tmdb"]));
  assert.deepEqual(real.titles.sort(), ["New Release", "Old Classic"]);
  const synth = await mixedGraph.search(mplan({ intent: "search", target: "movies", filters: { directors: ["Christopher Nolan"] } }, ["synthetic"]));
  assert.deepEqual(synth.titles, ["Movie 0099"]);
});

test("year filters and sort order are applied", async () => {
  const p = mplan({ intent: "search", target: "movies", filters: { genres: ["Sci-Fi"], yearFrom: 2000 } }, ["tmdb"]);
  assert.deepEqual((await mixedGraph.search(p)).titles, ["New Release"]);
  const newest = await mixedGraph.search(mplan({ intent: "search", target: "movies", sort: "newest", filters: { genres: ["Sci-Fi"] } }, ["tmdb"]));
  assert.deepEqual(newest.titles, ["New Release", "Old Classic"]);
  const rated = await mixedGraph.search(mplan({ intent: "search", target: "movies", sort: "rating", filters: { genres: ["Sci-Fi"] } }, ["tmdb"]));
  assert.equal(rated.titles[0], "Old Classic");
});

test("impossible years are dropped and Cypher stays parameterized", () => {
  const p = mplan({ intent: "search", target: "movies", filters: { genres: ["Sci-Fi"], yearFrom: 1200, yearTo: 1999 } }, ["tmdb"]);
  assert.equal(p.filters.yearFrom, null);
  assert.equal(p.filters.yearTo, 1999);
  const c = compileCypher(p);
  assert.match(c.cypher, /m\.year <= \$yearTo/);
  assert.match(c.cypher, /m\.source IN \$sources/);
  assert.equal(c.params.yearTo, 1999);
});

test("rule planner understands decades and recency", () => {
  const d = mplan(rulePlan("sci-fi movies from the 90s", [], mixed), ["tmdb"]);
  assert.equal(d.filters.yearFrom, 1990);
  assert.equal(d.filters.yearTo, 1999);
  const n = mplan(rulePlan("latest sci-fi movies", [], mixed), ["tmdb"]);
  assert.equal(n.sort, "newest");
  assert.ok(n.filters.yearFrom >= new Date().getFullYear() - 3);
});

test("the same person spelled differently across datasets is one entity", () => {
  const c = createCatalog([
    { title: "A", source: "synthetic", director: "Bong Joon-ho", actors: ["Song Kang-ho"], genre: ["Drama"] },
    { title: "B", source: "synthetic", director: "Bong Joon-ho", actors: [], genre: ["Drama"] },
    { title: "C", source: "tmdb", director: "Bong Joon Ho", actors: ["Song Kang Ho"], genre: ["Thriller"] },
  ]);
  assert.equal(c.byTitle.get("C").director, "Bong Joon-ho");
  assert.deepEqual(c.byTitle.get("C").actors, ["Song Kang-ho"]);
  assert.equal(c.resolve("person", "Bong Joon Ho").value, "Bong Joon-ho");
});

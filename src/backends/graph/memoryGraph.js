// In-memory graph backend. Zero setup: built from movies.json at startup, so
// the whole app (and the eval suite) runs without Neo4j. It mirrors the
// Neo4j backend's behaviour exactly; tests assert the two agree.

import { movieMatches, projectTarget, sortMovies } from "./filterSemantics.js";

export class MemoryGraph {
  constructor(catalog) {
    this.name = "memory";
    this.catalog = catalog;
    // adjacency for path finding: node key -> Set(neighbor keys)
    this.adj = new Map();
    const link = (a, b) => {
      if (!this.adj.has(a)) this.adj.set(a, new Set());
      if (!this.adj.has(b)) this.adj.set(b, new Set());
      this.adj.get(a).add(b);
      this.adj.get(b).add(a);
    };
    for (const m of catalog.movies) {
      link(`movie:${m.title}`, `person:${m.director}`);
      for (const a of m.actors) link(`movie:${m.title}`, `person:${a}`);
    }
  }

  async init() {
    return { ok: true, detail: `${this.catalog.movies.length} movies in memory` };
  }

  async search(plan) {
    const f = plan.filters;
    const movies = this.catalog.movies.filter((m) => movieMatches(m, f));

    if (plan.aggregate === "count") return { kind: "count", count: movies.length, titles: movies.map((m) => m.title) };

    if (plan.target === "movies") {
      return { kind: "movies", titles: sortMovies(movies, plan.sort).map((m) => m.title), total: movies.length };
    }

    const counts = new Map();
    const evidence = new Map();
    for (const m of movies) {
      for (const v of projectTarget(m, plan.target, f)) {
        counts.set(v, (counts.get(v) || 0) + 1);
        if (!evidence.has(v)) evidence.set(v, []);
        evidence.get(v).push(m.title);
      }
    }
    const rows = [...counts.entries()]
      .map(([name, count]) => ({ name, count, movies: evidence.get(name) }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return { kind: "entities", rows, total: rows.length, movieCount: movies.length };
  }

  // Shortest path between two people over ACTED_IN / DIRECTED_BY edges (BFS).
  async path(from, to, sources = null) {
    const start = `person:${from}`;
    const goal = `person:${to}`;
    if (!this.adj.has(start) || !this.adj.has(goal)) return { nodes: [] };
    const prev = new Map([[start, null]]);
    const queue = [start];
    while (queue.length) {
      const cur = queue.shift();
      if (cur === goal) break;
      // deterministic order for reproducible answers
      for (const n of [...this.adj.get(cur)].sort()) {
        if (sources && n.startsWith("movie:") && !sources.includes(this.catalog.byTitle.get(n.slice(6))?.source)) continue;
        if (!prev.has(n)) {
          prev.set(n, cur);
          queue.push(n);
        }
      }
    }
    if (!prev.has(goal)) return { nodes: [] };
    const nodes = [];
    for (let n = goal; n; n = prev.get(n)) nodes.unshift(n);

    // How strong is the link? Count every movie they share directly.
    const shared = this.catalog
      .moviesIn(sources)
      .filter((m) => [m.director, ...m.actors].includes(from) && [m.director, ...m.actors].includes(to))
      .map((m) => m.title);
    return { nodes, sharedMovies: shared };
  }

  async health() {
    return { ok: true, backend: this.name };
  }
}

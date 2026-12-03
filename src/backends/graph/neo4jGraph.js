// Neo4j backend: compiles a validated plan into *parameterized* Cypher.
// User text never reaches the query string, only $parameters, so the LLM
// cannot be prompt-injected into running arbitrary Cypher.

import neo4j from "neo4j-driver";

export const compileFilterCypher = (f) => {
  const where = [];
  if (f.sources) where.push("m.source IN $sources");
  if (f.yearFrom) where.push("m.year >= $yearFrom");
  if (f.yearTo) where.push("m.year <= $yearTo");
  if (f.directors.length) where.push("EXISTS { MATCH (m)-[:DIRECTED_BY]->(d:Person) WHERE d.name IN $directors }");
  if (f.actors.length) where.push("ALL(a IN $actors WHERE EXISTS { MATCH (:Person {name: a})-[:ACTED_IN]->(m) })");
  if (f.genres.length) where.push("EXISTS { MATCH (m)-[:HAS_GENRE]->(g:Genre) WHERE g.name IN $genres }");
  if (f.themes.length) where.push("ALL(t IN $themes WHERE EXISTS { MATCH (m)-[:HAS_THEME]->(:Theme {name: t}) })");
  if (f.titles.length) where.push("m.title IN $titles");
  if (f.award)
    where.push(
      "EXISTS { MATCH (m)-[:WON]->(w:AwardWin)-[:TYPE]->(at:AwardType) WHERE at.name = $award" +
        (f.awardCategory ? " AND w.category = $awardCategory" : "") +
        " }"
    );
  return `MATCH (m:Movie)${where.length ? `\nWHERE ${where.join("\n  AND ")}` : ""}`;
};

export const compileCypher = (plan) => {
  const f = plan.filters;
  const params = {
    directors: f.directors,
    actors: f.actors,
    genres: f.genres,
    themes: f.themes,
    titles: f.titles,
    award: f.award,
    awardCategory: f.awardCategory,
    yearFrom: f.yearFrom,
    yearTo: f.yearTo,
    sources: f.sources,
  };
  if (plan.intent === "path") {
    return {
      cypher: `MATCH (a:Person {name: $from}), (b:Person {name: $to})
MATCH p = shortestPath((a)-[:ACTED_IN|DIRECTED_BY*..8]-(b))${f.sources ? "\nWHERE ALL(n IN nodes(p) WHERE NOT n:Movie OR n.source IN $sources)" : ""}
RETURN [n IN nodes(p) | coalesce(n.name, n.title)] AS names,
       [n IN nodes(p) | labels(n)[0]] AS labels`,
      params: { from: plan.path.from, to: plan.path.to, ...(f.sources ? { sources: f.sources } : {}) },
    };
  }
  const base = compileFilterCypher(f);
  if (plan.aggregate === "count") return { cypher: `${base}\nRETURN count(m) AS count`, params };
  const order = {
    rating: "coalesce(m.rating, -1) DESC, coalesce(m.votes, 0) DESC",
    newest: "coalesce(m.year, 0) DESC, coalesce(m.votes, 0) DESC",
    oldest: "coalesce(m.year, 9999) ASC, coalesce(m.votes, 0) DESC",
  }[plan.sort] || "coalesce(m.votes, 0) DESC";
  if (plan.target === "movies") return { cypher: `${base}\nRETURN m.title AS title\nORDER BY ${order}, title`, params };

  const hop = {
    actors: "MATCH (x:Person)-[:ACTED_IN]->(m)\nWHERE NOT x.name IN $actors",
    directors: "MATCH (m)-[:DIRECTED_BY]->(x:Person)\nWHERE size($directors) = 0",
    genres: "MATCH (m)-[:HAS_GENRE]->(x:Genre)\nWHERE NOT x.name IN $genres",
    themes: "MATCH (m)-[:HAS_THEME]->(x:Theme)\nWHERE NOT x.name IN $themes",
  }[plan.target];
  return {
    cypher: `${base}\n${hop}\nRETURN x.name AS name, count(DISTINCT m) AS count, collect(DISTINCT m.title)[0..25] AS movies\nORDER BY count DESC, name`,
    params,
  };
};

export class Neo4jGraph {
  constructor({ uri, user, password }) {
    this.name = "neo4j";
    this.driver = neo4j.driver(uri, neo4j.auth.basic(user, password), {
      disableLosslessIntegers: true,
      connectionTimeout: 8000,
    });
  }

  async init() {
    await this.driver.verifyConnectivity();
    const s = this.driver.session({ defaultAccessMode: neo4j.session.READ });
    try {
      const r = await s.run("MATCH (m:Movie) RETURN count(m) AS c");
      const c = r.records[0].get("c");
      if (!c) throw new Error("Neo4j is reachable but has no :Movie nodes (run npm run graph:insert)");
      return { ok: true, detail: `${c} movies in Neo4j` };
    } finally {
      await s.close();
    }
  }

  async run(cypher, params) {
    // READ sessions: the database itself rejects writes from the query path.
    const s = this.driver.session({ defaultAccessMode: neo4j.session.READ });
    try {
      return (await s.run(cypher, params)).records.map((r) => r.toObject());
    } finally {
      await s.close();
    }
  }

  async search(plan) {
    const { cypher, params } = compileCypher(plan);
    const rows = await this.run(cypher, params);
    if (plan.aggregate === "count") return { kind: "count", count: rows[0]?.count ?? 0, titles: [] };
    if (plan.target === "movies") return { kind: "movies", titles: rows.map((r) => r.title), total: rows.length };
    return { kind: "entities", rows, total: rows.length };
  }

  async path(from, to, sources = null) {
    const { cypher, params } = compileCypher({ intent: "path", path: { from, to }, filters: { sources } });
    const rows = await this.run(cypher, params);
    if (!rows.length) return { nodes: [] };
    const nodes = rows[0].names.map((n, i) => `${rows[0].labels[i] === "Movie" ? "movie" : "person"}:${n}`);
    const shared = await this.run(
      "MATCH (a:Person {name: $from})-[:ACTED_IN|DIRECTED_BY]-(m:Movie)-[:ACTED_IN|DIRECTED_BY]-(b:Person {name: $to}) WHERE $sources IS NULL OR m.source IN $sources RETURN DISTINCT m.title AS title ORDER BY title",
      { from, to, sources }
    );
    return { nodes, sharedMovies: shared.map((r) => r.title) };
  }

  async health() {
    try {
      await this.driver.verifyConnectivity();
      return { ok: true, backend: this.name };
    } catch (e) {
      return { ok: false, backend: this.name, error: e.message };
    }
  }
}

// Loads movies into Neo4j. Idempotent (MERGE everywhere, so re-running never
// duplicates nodes) and batched with UNWIND (one round trip per 100 movies
// instead of one per movie).
import neo4j from "neo4j-driver";
import { config } from "../../config/env.js";
import { normalizeMovie } from "../../core/catalog.js";

export const SCHEMA_STATEMENTS = [
  "CREATE CONSTRAINT movie_title IF NOT EXISTS FOR (m:Movie) REQUIRE m.title IS UNIQUE",
  "CREATE CONSTRAINT person_name IF NOT EXISTS FOR (p:Person) REQUIRE p.name IS UNIQUE",
  "CREATE CONSTRAINT genre_name IF NOT EXISTS FOR (g:Genre) REQUIRE g.name IS UNIQUE",
  "CREATE CONSTRAINT theme_name IF NOT EXISTS FOR (t:Theme) REQUIRE t.name IS UNIQUE",
  "CREATE CONSTRAINT award_type IF NOT EXISTS FOR (a:AwardType) REQUIRE a.name IS UNIQUE",
];

const INSERT = `
UNWIND $movies AS movie
MERGE (m:Movie {title: movie.title})
SET m.year = movie.year, m.source = movie.source, m.rating = movie.rating, m.votes = movie.votes, m.overview = movie.overview
MERGE (d:Person {name: movie.director})
MERGE (m)-[:DIRECTED_BY]->(d)
FOREACH (actor IN movie.actors | MERGE (a:Person {name: actor}) MERGE (a)-[:ACTED_IN]->(m))
FOREACH (genre IN movie.genres | MERGE (g:Genre {name: genre}) MERGE (m)-[:HAS_GENRE]->(g))
FOREACH (theme IN movie.themes | MERGE (t:Theme {name: theme}) MERGE (m)-[:HAS_THEME]->(t))
FOREACH (award IN movie.awards |
  MERGE (at:AwardType {name: award.name})
  MERGE (m)-[:WON]->(w:AwardWin {movie: movie.title, category: coalesce(award.category, 'General')})
  MERGE (w)-[:TYPE]->(at))
`;

export const insertMovies = async (rawMovies, { batchSize = 100, onProgress } = {}) => {
  const driver = neo4j.driver(config.neo4j.uri, neo4j.auth.basic(config.neo4j.user, config.neo4j.password));
  const session = driver.session();
  try {
    for (const stmt of SCHEMA_STATEMENTS) await session.run(stmt);
    const movies = rawMovies.map(normalizeMovie).map((m) => ({ rating: null, votes: null, overview: null, ...m }));
    for (let i = 0; i < movies.length; i += batchSize) {
      const batch = movies.slice(i, i + batchSize);
      await session.executeWrite((tx) => tx.run(INSERT, { movies: batch }));
      onProgress?.(Math.min(i + batchSize, movies.length), movies.length);
    }
  } finally {
    await session.close();
    await driver.close();
  }
};

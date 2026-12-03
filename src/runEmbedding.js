// Step 3 of the offline pipeline: movies.json -> embeddings -> MongoDB Atlas.
// Usage: npm run embed
// (Not needed for local mode: the in-memory vector index builds and caches its own embeddings.)
import fs from "fs";
import { MongoClient } from "mongodb";
import { config } from "./config/env.js";
import { normalizeMovie } from "./core/catalog.js";
import { buildEmbeddingText } from "./modules/vector/embeddingBuilder.js";
import { getEmbeddings, EMBEDDING_MODEL } from "./modules/vector/embeddingService.js";

const run = async () => {
  const movies = JSON.parse(fs.readFileSync(config.dataPath, "utf8")).map(normalizeMovie);
  console.log(`Embedding ${movies.length} movies with ${EMBEDDING_MODEL}…`);
  const vectors = await getEmbeddings(movies.map(buildEmbeddingText));

  const client = new MongoClient(config.mongoUri);
  await client.connect();
  try {
    const col = client.db(config.mongoDb).collection("movies");
    const ops = movies.map((m, i) => ({
      updateOne: {
        filter: { title: m.title },
        update: { $set: { title: m.title, director: m.director, genre: m.genres, themes: m.themes, embedding: vectors[i], model: EMBEDDING_MODEL } },
        upsert: true,
      },
    }));
    const r = await col.bulkWrite(ops, { ordered: false });
    console.log(`Upserted ${r.upsertedCount}, updated ${r.modifiedCount}.`);
    console.log('Create an Atlas Vector Search index "movie_index": { "fields": [ { "type": "vector", "path": "embedding", "numDimensions": 384, "similarity": "cosine" }, { "type": "filter", "path": "title" } ] }');
  } finally {
    await client.close();
  }
};

run().catch((err) => {
  console.error("Embedding pipeline failed:", err.message);
  process.exit(1);
});

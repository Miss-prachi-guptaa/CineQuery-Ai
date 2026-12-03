// MongoDB Atlas Vector Search backend.
// Requires an Atlas vector index named "movie_index" on `embedding` (384 dims, cosine)
// with `title` declared as a filter field. Populate with: npm run embed
import { MongoClient } from "mongodb";

export class MongoVector {
  constructor({ uri, dbName }) {
    this.name = "mongo";
    this.client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
    this.dbName = dbName;
  }

  async init() {
    await this.client.connect();
    this.col = this.client.db(this.dbName).collection("movies");
    const n = await this.col.estimatedDocumentCount();
    if (!n) throw new Error("MongoDB is reachable but the movies collection is empty (run npm run embed)");
    return { ok: true, detail: `${n} embeddings in MongoDB Atlas` };
  }

  async search(queryVector, { k = 12, candidates = null, exclude = [], sources = null } = {}) {
    const filter = {};
    if (sources && !candidates) filter.source = { $in: sources };
    if (candidates) filter.title = { $in: candidates.filter((t) => !exclude.includes(t)) };
    else if (exclude.length) filter.title = { $nin: exclude };
    const rows = await this.col
      .aggregate([
        {
          $vectorSearch: {
            index: "movie_index",
            path: "embedding",
            queryVector,
            numCandidates: Math.max(100, k * 10),
            limit: k,
            ...(Object.keys(filter).length ? { filter } : {}),
          },
        },
        { $project: { _id: 0, title: 1, score: { $meta: "vectorSearchScore" } } },
      ])
      .toArray();
    // Atlas cosine score is (1 + cos) / 2; convert back so both backends report cosine.
    return rows.map((r) => ({ title: r.title, score: r.score * 2 - 1 }));
  }

  async vectorFor(title) {
    const doc = await this.col.findOne({ title }, { projection: { embedding: 1 } });
    return doc?.embedding || null;
  }

  async health() {
    try {
      await this.client.db(this.dbName).command({ ping: 1 });
      return { ok: true, backend: this.name };
    } catch (e) {
      return { ok: false, backend: this.name, error: e.message };
    }
  }
}

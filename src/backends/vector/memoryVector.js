// In-memory vector index (exact cosine / brute force). For 1k-100k vectors this
// is fast enough (<5 ms here) and needs no infrastructure. Embeddings are cached
// on disk so they are computed once.

import fs from "fs";
import crypto from "crypto";
import { buildEmbeddingText } from "../../modules/vector/embeddingBuilder.js";
import { getEmbeddings, cosine, EMBEDDING_MODEL } from "../../modules/vector/embeddingService.js";

export class MemoryVector {
  constructor(catalog, cachePath) {
    this.name = "memory";
    this.catalog = catalog;
    this.cachePath = cachePath;
    this.vectors = new Map();
  }

  async init() {
    const texts = this.catalog.movies.map(buildEmbeddingText);
    const fingerprint = crypto.createHash("sha1").update(EMBEDDING_MODEL + texts.join("\u0000")).digest("hex");

    if (this.cachePath && fs.existsSync(this.cachePath)) {
      try {
        const cached = JSON.parse(fs.readFileSync(this.cachePath, "utf8"));
        if (cached.fingerprint === fingerprint) {
          for (const [t, v] of Object.entries(cached.vectors)) this.vectors.set(t, v);
          return { ok: true, detail: `${this.vectors.size} embeddings loaded from cache` };
        }
      } catch {
        /* rebuild */
      }
    }
    const started = Date.now();
    const vecs = await getEmbeddings(texts);
    this.catalog.movies.forEach((m, i) => this.vectors.set(m.title, vecs[i].map((x) => Number(x.toFixed(5)))));
    if (this.cachePath) {
      fs.writeFileSync(this.cachePath, JSON.stringify({ model: EMBEDDING_MODEL, fingerprint, vectors: Object.fromEntries(this.vectors) }));
    }
    return { ok: true, detail: `${this.vectors.size} embeddings built in ${Date.now() - started} ms` };
  }

  /** Top-k by cosine similarity, optionally restricted to candidate titles (hybrid search). */
  async search(queryVector, { k = 12, candidates = null, exclude = [], sources = null } = {}) {
    const pool = candidates ? candidates : sources ? this.catalog.moviesIn(sources).map((m) => m.title) : [...this.vectors.keys()];
    const scored = [];
    for (const title of pool) {
      if (exclude.includes(title)) continue;
      const v = this.vectors.get(title);
      if (v) scored.push({ title, score: cosine(queryVector, v) });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, k);
  }

  async vectorFor(title) {
    return this.vectors.get(title) || null;
  }

  async health() {
    return { ok: this.vectors.size > 0, backend: this.name };
  }
}

// Local sentence embeddings (all-MiniLM-L6-v2, 384-dim) via transformers.js.
// Runs on CPU inside Node: no embedding API cost, no network after first download.
import { pipeline } from "@xenova/transformers";

export const EMBEDDING_MODEL = "Xenova/all-MiniLM-L6-v2";

let extractorPromise;

const getExtractor = () => {
  if (!extractorPromise) extractorPromise = pipeline("feature-extraction", EMBEDDING_MODEL);
  return extractorPromise;
};

export const warmUpEmbeddings = () => getExtractor();

export const getEmbedding = async (text) => {
  const extractor = await getExtractor();
  const output = await extractor(text, { pooling: "mean", normalize: true });
  return Array.from(output.data);
};

// Small batches keep peak memory low enough for 512 MB hosts (e.g. Render free tier).
export const getEmbeddings = async (texts, batchSize = 8) => {
  const extractor = await getExtractor();
  const out = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const t = await extractor(batch, { pooling: "mean", normalize: true });
    const dim = t.dims[t.dims.length - 1];
    for (let j = 0; j < batch.length; j++) out.push(Array.from(t.data.slice(j * dim, (j + 1) * dim)));
  }
  return out;
};

export const cosine = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s; // vectors are L2-normalized, so dot product == cosine similarity
};

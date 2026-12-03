// Picks storage backends at startup. "auto" prefers the cloud stores and
// degrades gracefully to in-memory ones, reporting why in /api/health.

import { config } from "../config/env.js";
import { MemoryGraph } from "./graph/memoryGraph.js";
import { Neo4jGraph } from "./graph/neo4jGraph.js";
import { MemoryVector } from "./vector/memoryVector.js";
import { MongoVector } from "./vector/mongoVector.js";

const withTimeout = (p, ms, label) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${label} timed out after ${ms} ms`)), ms))]);

const tryCloud = async (mode, configured, makeCloud, makeLocal, label) => {
  const status = { requested: mode, fallbackReason: null };
  if (mode !== "memory" && configured) {
    const cloud = makeCloud();
    try {
      const info = await withTimeout(cloud.init(), 10000, label);
      return { backend: cloud, status: { ...status, active: cloud.name, detail: info.detail } };
    } catch (err) {
      if (mode !== "auto") throw new Error(`${label} unavailable: ${err.message}`);
      status.fallbackReason = `${label}: ${err.message.split("\n")[0].slice(0, 160)}`;
    }
  } else if (mode !== "memory") {
    status.fallbackReason = `${label} not configured`;
  }
  const local = makeLocal();
  const info = await local.init();
  return { backend: local, status: { ...status, active: local.name, detail: info.detail } };
};

export const initBackends = async (catalog) => {
  const [graph, vector] = await Promise.all([
    tryCloud(
      config.graphBackend,
      config.neo4j.uri && config.neo4j.password,
      () => new Neo4jGraph(config.neo4j),
      () => new MemoryGraph(catalog),
      "Neo4j"
    ),
    tryCloud(
      config.vectorBackend,
      config.mongoUri,
      () => new MongoVector({ uri: config.mongoUri, dbName: config.mongoDb }),
      () => new MemoryVector(catalog, config.embeddingsCachePath),
      "MongoDB"
    ),
  ]);
  return { graph: graph.backend, vector: vector.backend, status: { graph: graph.status, vector: vector.status } };
};

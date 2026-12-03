import dotenv from "dotenv";

dotenv.config({ quiet: true });

const bool = (v, d = false) =>
  v === undefined ? d : ["1", "true", "yes"].includes(String(v).toLowerCase());

export const config = {
  port: Number(process.env.PORT || 5000),
  isProd: process.env.NODE_ENV === "production",

  // LLM (Groq, OpenAI-compatible API)
  groqApiKey: process.env.GROQ_API_KEY || "",
  plannerModel: process.env.GROQ_MODEL || "openai/gpt-oss-20b",
  answerModel: process.env.GROQ_ANSWER_MODEL || process.env.GROQ_MODEL || "openai/gpt-oss-20b",
  llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS || 15000),

  // Storage backends: "auto" tries the cloud store and falls back to in-memory.
  graphBackend: (process.env.GRAPH_BACKEND || "auto").toLowerCase(), // auto | neo4j | memory
  vectorBackend: (process.env.VECTOR_BACKEND || "auto").toLowerCase(), // auto | mongo | memory
  neo4j: {
    uri: process.env.NEO4J_URI || "",
    user: process.env.NEO4J_USERNAME || process.env.NEO4J_USER || "",
    password: process.env.NEO4J_PASSWORD || "",
  },
  mongoUri: process.env.MONGO_URI || "",
  mongoDb: process.env.MONGO_DB || "Movie_recommendation",

  tmdbApiKey: process.env.TMDB_API_KEY || "",

  dataPath: process.env.DATA_PATH || "data/processed/movies.json",
  // Extra datasets merged into the catalog (real movies from `npm run data:tmdb`).
  extraDataPaths: (process.env.EXTRA_DATA_PATHS || "data/processed/movies.tmdb.json").split(",").map((s) => s.trim()).filter(Boolean),
  embeddingsCachePath: process.env.EMBEDDINGS_CACHE || "data/processed/embeddings.cache.json",

  // Guardrails
  maxQueryLength: Number(process.env.MAX_QUERY_LENGTH || 300),
  rateLimitPerMinute: Number(process.env.RATE_LIMIT_PER_MINUTE || 30),
  corsOrigin: process.env.CORS_ORIGIN || "*",
  enableLlm: bool(process.env.ENABLE_LLM, true),
};

export const llmEnabled = () => config.enableLlm && Boolean(config.groqApiKey);

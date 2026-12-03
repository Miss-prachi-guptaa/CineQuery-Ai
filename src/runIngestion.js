// Step 1 of the offline pipeline: PDF -> chunks -> batched LLM extraction -> data/processed/movies.json
// Usage: npm run ingest
import "./config/env.js";
import { runIngestionPipeline } from "./modules/ingestion/ingestionPipeline.js";

runIngestionPipeline();

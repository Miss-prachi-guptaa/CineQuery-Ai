// Step 2 of the offline pipeline: movies.json -> Neo4j knowledge graph.
// Usage: npm run graph:insert
import fs from "fs";
import { config } from "./config/env.js";
import { insertMovies } from "./modules/graph/graphInserter.js";

const movies = [config.dataPath, ...config.extraDataPaths]
  .filter((f) => fs.existsSync(f))
  .flatMap((f) => JSON.parse(fs.readFileSync(f, "utf8")));
console.log(`Inserting ${movies.length} movies into Neo4j…`);
const t = Date.now();
insertMovies(movies, { onProgress: (n, total) => console.log(`  ${n}/${total}`) })
  .then(() => console.log(`Done in ${Date.now() - t} ms`))
  .catch((err) => {
    console.error("Graph insert failed:", err.message);
    process.exit(1);
  });

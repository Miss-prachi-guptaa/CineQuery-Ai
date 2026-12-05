import { useEffect, useState } from "react";
import { ArrowDown, ArrowRight } from "lucide-react";
import { getJson } from "../lib/api";

const Box = ({ title, sub, tone = "zinc" }) => {
  const tones = {
    zinc: "border-white/10",
    rose: "border-rose-400/30 bg-rose-400/[0.05]",
    amber: "border-amber-400/30 bg-amber-400/[0.05]",
    sky: "border-sky-400/30 bg-sky-400/[0.05]",
    violet: "border-violet-400/30 bg-violet-400/[0.05]",
  };
  return (
    <div className={`rounded-xl border px-3.5 py-2.5 ${tones[tone]}`}>
      <div className="text-sm font-semibold">{title}</div>
      {sub && <div className="mt-0.5 text-xs leading-snug text-zinc-400">{sub}</div>}
    </div>
  );
};

const Arrow = ({ down }) => <div className="grid place-items-center text-zinc-600">{down ? <ArrowDown size={16} /> : <ArrowRight size={16} />}</div>;

const DECISIONS = [
  ["LLM fills a typed plan, never raw Cypher", "The planner returns JSON that is validated, entity-resolved against the catalog and compiled into parameterized, read-only Cypher. Prompt injection cannot turn into a database write."],
  ["One planner call instead of a chain", "Routing and entity extraction happen in a single schema-aware call. v1 made two sequential LLM calls (classify, then extract) before touching the database."],
  ["Hybrid retrieval", "Hard constraints (director, award, genre) go to the graph for exact answers; fuzzy intent (\"dark\", \"mind-bending\") goes to embeddings. Hybrid queries filter in the graph, then re-rank the candidates by vector similarity."],
  ["Graceful degradation", "If Neo4j or MongoDB Atlas are unreachable the API falls back to an in-memory graph and vector index; if the LLM is rate-limited a deterministic rule planner and template answers take over. The trace says which path ran."],
  ["Grounded, cited answers", "The answer model only sees the retrieved rows and must cite them as [n]. Clicking a citation jumps to its source card."],
  ["Measured, not guessed", "An eval harness scores plan accuracy, execution accuracy and semantic relevance on a golden set, comparing the LLM planner with the rule-based baseline."],
  ["Conversational context", "Follow-ups such as \"only the Oscar winners\" are rewritten into standalone questions using recent turns."],
  ["Production hygiene", "Rate limiting, input limits, LRU result cache, per-stage latency metrics, token accounting, health checks and unit tests."],
];

const pctf = (x) => (x == null ? "–" : `${(x * 100).toFixed(0)}%`);

export default function HowItWorks({ meta, onTry }) {
  const [evalData, setEval] = useState(null);
  useEffect(() => {
    getJson("/api/eval").then(setEval).catch(() => setEval({ runs: [] }));
  }, []);

  return (
    <section className="animate-rise space-y-10 pt-12">
      <div className="max-w-3xl">
        <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">How CineQuery answers a question</h1>
        <p className="mt-3 text-zinc-400">
          A GraphRAG system: an offline pipeline turns an unstructured PDF into a knowledge graph and embeddings, and an online pipeline plans, retrieves and answers each question.
          Every answer has a <span className="text-zinc-200">“How it was answered”</span> tab with the real plan, Cypher and timings.
        </p>
      </div>

      <div className="card p-4 sm:p-6">
        <div className="label mb-4">Offline · ingestion (npm run ingest → graph:insert → embed)</div>
        <div className="grid grid-cols-1 items-center gap-2 md:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr]">
          <Box title="movies.pdf" sub="Unstructured source document" />
          <Arrow />
          <Box title="Chunk + batch" sub="Split per movie, batches, parallel workers" />
          <Arrow />
          <Box title="LLM extraction" sub="Structured JSON with retry + backoff for rate limits" tone="rose" />
          <Arrow />
          <div className="grid gap-2">
            <Box title="Neo4j knowledge graph" sub="Movie, Person, Genre, Theme, Award nodes" tone="amber" />
            <Box title="Vector index" sub="384-d MiniLM embeddings (Atlas or in-memory)" tone="sky" />
          </div>
        </div>
      </div>

      <div className="card p-4 sm:p-6">
        <div className="label mb-4">Online · one question</div>
        <div className="grid grid-cols-1 items-stretch gap-2 md:grid-cols-[1fr_auto_1.2fr_auto_1.4fr_auto_1fr]">
          <Box title="Question + history" sub="“dark sci-fi by Villeneuve”" />
          <Arrow />
          <Box title="LLM planner" sub="Schema-aware prompt → JSON plan → validation, fuzzy entity resolution (“nolan” → Christopher Nolan)" tone="rose" />
          <Arrow />
          <div className="grid gap-2">
            <Box title="Graph" sub="Facts, counts, rankings, shortest paths" tone="amber" />
            <Box title="Vector" sub="Mood, plot, “movies like…”" tone="sky" />
            <Box title="Hybrid" sub="Graph candidates re-ranked by similarity" tone="violet" />
          </div>
          <Arrow />
          <Box title="Grounded answer" sub="Streamed over SSE with [n] citations, result cards, subgraph and trace" tone="rose" />
        </div>
      </div>

      <div>
        <div className="label mb-3">Design decisions</div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {DECISIONS.map(([t, d]) => (
            <div key={t} className="card p-5">
              <div className="font-semibold">{t}</div>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{d}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="card p-4 sm:p-6">
        <div className="label mb-4">Evaluation · {evalData?.runs?.[0]?.n ?? "–"} golden questions (npm run eval)</div>
        {evalData?.runs?.length ? (
          <div className="overflow-x-auto">
            <div className="scrollbar-thin -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0"><table className="w-full min-w-[520px] text-sm">
              <thead className="text-left text-xs text-zinc-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Planner</th>
                  <th className="py-2 pr-4 font-medium">Plan accuracy</th>
                  <th className="py-2 pr-4 font-medium">Execution accuracy</th>
                  <th className="py-2 pr-4 font-medium">Semantic relevance@10</th>
                  <th className="py-2 font-medium">Planner p50 / p95</th>
                </tr>
              </thead>
              <tbody>
                {evalData.runs.map((r) => (
                  <tr key={r.mode} className="border-t border-white/5">
                    <td className="py-2.5 pr-4">{r.mode === "llm" ? `LLM (${r.model})` : "Rule-based baseline"}</td>
                    <td className="py-2.5 pr-4 font-semibold">{pctf(r.planAccuracy)}</td>
                    <td className="py-2.5 pr-4">{pctf(r.executionAccuracy)}</td>
                    <td className="py-2.5 pr-4">{pctf(r.relevanceAt10)}</td>
                    <td className="py-2.5 tabular-nums">{r.latency.p50} / {r.latency.p95} ms</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </div>
        ) : (
          <p className="text-sm text-zinc-500">No eval results yet. Run <code className="text-zinc-300">npm run eval</code> on the server.</p>
        )}
      </div>

      <div className="card flex flex-wrap items-center gap-3 p-4 sm:p-6">
        <div className="mr-auto">
          <div className="font-semibold">See it on a real question</div>
          <div className="text-sm text-zinc-400">Then open the “How it was answered” tab.</div>
        </div>
        {(meta?.examples || []).slice(0, 3).map((e) => (
          <button key={e.q} onClick={() => onTry(e.q)} className="btn border border-white/10 hover:bg-white/5">
            {e.q}
          </button>
        ))}
      </div>
    </section>
  );
}

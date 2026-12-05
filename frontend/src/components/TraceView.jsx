import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { fmtMs } from "../lib/ui";

const STAGE_INFO = {
  plan: ["Plan", "LLM turns the question into a validated JSON plan (or rule planner fallback)"],
  "graph.search": ["Graph query", "Parameterized Cypher over the knowledge graph"],
  "graph.filter": ["Graph filter", "Hard filters produce the candidate set for re-ranking"],
  "graph.path": ["Shortest path", "Breadth-first shortestPath between two people"],
  embed: ["Embed", "Local MiniLM model turns the mood words into a 384-d vector"],
  "vector.anchor": ["Anchor vector", "Look up the stored embedding of the reference movie"],
  "vector.search": ["Vector search", "Cosine-similarity nearest neighbours"],
  enrich: ["Enrich", "Fetch people photos from TMDB (cached)"],
  answer: ["Answer", "LLM writes a cited answer from the retrieved rows only"],
};

const Code = ({ children, label }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <div className="label mb-2">{label}</div>
      <button
        onClick={() => {
          navigator.clipboard.writeText(children);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
        className="absolute right-2 top-8 text-zinc-500 hover:text-zinc-200"
        title="Copy"
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
      <pre className="scrollbar-thin overflow-x-auto rounded-xl border border-white/5 bg-black/40 p-4 font-mono text-[12.5px] [font-variant-ligatures:none] leading-relaxed text-zinc-300">{children}</pre>
    </div>
  );
};

export default function TraceView({ plan, trace }) {
  if (!trace) return null;
  const stages = trace.stages || [];
  const total = trace.totalMs || stages.reduce((s, x) => s + x.ms, 0) || 1;
  const planShown = { ...plan, filters: Object.fromEntries(Object.entries(plan.filters).filter(([, v]) => v && (!Array.isArray(v) || v.length))) };
  for (const k of Object.keys(planShown)) if (planShown[k] === null) delete planShown[k];

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
      <div className="card p-5 lg:col-span-2">
        <div className="label mb-4">Pipeline · {fmtMs(total)} {trace.cacheHit && "· served from cache"}</div>
        <ol className="space-y-3.5">
          {stages.map((s, i) => {
            const [name, desc] = STAGE_INFO[s.name] || [s.name, ""];
            return (
              <li key={i}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium">{name}</span>
                  <span className="tabular-nums text-zinc-400">{fmtMs(s.ms)}</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded bg-white/5">
                  <div className="h-full rounded bg-gradient-to-r from-rose-400 to-violet-400" style={{ width: `${Math.max(1.5, (s.ms / total) * 100)}%` }} />
                </div>
                <div className="mt-1 text-xs text-zinc-500">
                  {s.detail || desc}
                  {s.tokens ? ` · ${s.tokens} tokens` : ""}
                </div>
              </li>
            );
          })}
        </ol>
        <div className="mt-5 space-y-1 border-t border-white/5 pt-4 text-xs text-zinc-500">
          <div>Graph backend: <span className="text-zinc-300">{trace.backends?.graph}</span> · Vector backend: <span className="text-zinc-300">{trace.backends?.vector}</span></div>
          {trace.candidates != null && <div>Graph candidates re-ranked: <span className="text-zinc-300">{trace.candidates}</span></div>}
          {trace.warnings?.map((w) => (
            <div key={w} className="text-amber-200/70">⚠ {w}</div>
          ))}
        </div>
      </div>
      <div className="space-y-4 lg:col-span-3">
        <div className="card p-5">
          <Code label="Query plan (LLM output after validation + entity resolution)">{JSON.stringify(planShown, null, 2)}</Code>
        </div>
        {trace.cypher && (
          <div className="card p-5">
            <Code label={`Cypher ${trace.backends?.graph === "neo4j" ? "executed on Neo4j" : "(equivalent query; the in-memory backend runs the same logic)"}`}>
              {`${trace.cypher}\n\n// params\n${JSON.stringify(trace.cypherParams, null, 2)}`}
            </Code>
            <p className="mt-3 text-xs text-zinc-500">The LLM never writes Cypher. It fills a typed plan; the server compiles it into a parameterized, read-only query, so prompt injection cannot become query injection.</p>
          </div>
        )}
      </div>
    </div>
  );
}

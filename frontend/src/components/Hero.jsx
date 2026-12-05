import { ArrowRight, Brain, Network, Sparkles, MessageSquare } from "lucide-react";
import { ROUTES } from "../lib/ui";
import DatasetSwitch from "./DatasetSwitch";

const STEPS = [
  { icon: MessageSquare, title: "1 · Ask in plain English", body: "Facts, rankings, moods or connections. Follow-up questions keep context." },
  { icon: Brain, title: "2 · An LLM plans the query", body: "It turns your words into a validated plan: which entities, which filters, which retrieval route." },
  { icon: Network, title: "3 · Graph + vectors retrieve", body: "Exact facts come from a knowledge graph, vibes from embeddings, or both combined." },
  { icon: Sparkles, title: "4 · A grounded, cited answer", body: "The answer only uses retrieved data and cites it. Open the trace to see every step." },
];

const GROUP_STYLE = { Graph: ROUTES.graph.color, Semantic: ROUTES.vector.color, Hybrid: ROUTES.hybrid.color, Path: ROUTES.graph.color, New: "text-emerald-300 border-emerald-400/30 bg-emerald-400/10" };

export default function Hero({ meta, onAsk, dataset, setDataset }) {
  const s = meta?.stats;
  return (
    <section className="animate-rise pt-14 sm:pt-20">
      <div className="mx-auto max-w-3xl text-center">
        <span className="chip mb-5">GraphRAG · Knowledge graph + vector search + LLM</span>
        <h1 className="text-4xl font-extrabold leading-[1.08] tracking-tight sm:text-6xl">
          Ask movie questions a <span className="bg-gradient-to-r from-rose-400 to-violet-400 bg-clip-text text-transparent">search box can't answer</span>
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg leading-relaxed text-zinc-400">
          "Which actors worked most with Spielberg?" needs relationships, not keywords. CineQuery plans your question with an LLM, answers it from a knowledge graph and
          semantic search, and shows exactly how it got there.
        </p>
        {s && (
          <p className="mt-4 text-sm text-zinc-500">
            {s.movies.toLocaleString()} movies{s.yearFrom ? ` (${s.yearFrom}–${s.yearTo})` : ""} · {s.directors.toLocaleString()} directors · {s.actors.toLocaleString()} actors · {s.genres} genres · {s.awardWins} Oscar wins
            <span className="block text-zinc-600">
              {dataset === "real" ? "Real movies from TMDB, including recent releases, with Best Picture / Best Director Oscars." : dataset === "synthetic" ? "Synthetic dataset extracted from a PDF by the LLM ingestion pipeline." : "Real TMDB movies plus the synthetic PDF dataset."}
            </span>
          </p>
        )}
        <div className="mt-5 flex justify-center">
          <DatasetSwitch dataset={dataset} setDataset={setDataset} datasets={meta?.datasets} />
        </div>
      </div>

      <div className="mt-12 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map(({ icon: Icon, title, body }) => (
          <div key={title} className="card p-5">
            <Icon size={18} className="text-rose-300" />
            <div className="mt-3 text-sm font-semibold">{title}</div>
            <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{body}</p>
          </div>
        ))}
      </div>

      <div className="mt-12">
        <div className="label mb-3">Try one · each shows a different capability</div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {(meta?.examples || []).map((ex) => (
            <button
              key={ex.q}
              onClick={() => onAsk(ex.q)}
              disabled={!meta?.ready}
              className="card group flex items-center gap-3 p-4 text-left transition hover:border-white/20 hover:bg-ink-800 disabled:opacity-50"
            >
              <span className={`chip shrink-0 ${GROUP_STYLE[ex.group]}`}>{ex.group}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] text-zinc-100">{ex.q}</span>
                <span className="block text-xs text-zinc-500">{ex.hint}</span>
              </span>
              <ArrowRight size={16} className="shrink-0 text-zinc-600 transition group-hover:translate-x-0.5 group-hover:text-zinc-300" />
            </button>
          ))}
        </div>
        {!meta && <p className="text-sm text-amber-300/80">Connecting to the API… the free host sleeps when idle, so the first visit can take about a minute. Examples appear here as soon as it answers.</p>}
        {!meta?.ready && meta && <p className="mt-3 text-sm text-amber-300/80">The API is building its vector index; examples unlock in a few seconds.</p>}
      </div>
    </section>
  );
}

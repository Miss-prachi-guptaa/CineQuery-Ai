import { Clapperboard, Code } from "lucide-react";

const Status = ({ meta, metaError }) => {
  if (metaError)
    return (
      <span className="chip border-amber-500/30 text-amber-200" title={`Retrying every few seconds. Free hosting sleeps when idle and takes about a minute to wake up. (${metaError})`}>
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
        <span className="hidden sm:inline">Waking up the API…</span>
        <span className="sm:hidden">Waking up…</span>
      </span>
    );
  if (!meta) return <span className="chip">Connecting…</span>;
  if (!meta.ready) return <span className="chip border-amber-500/30 text-amber-200"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />Warming up</span>;
  const g = meta.backends?.graph?.active;
  const v = meta.backends?.vector?.active;
  const title = [
    `Graph: ${g}${meta.backends?.graph?.fallbackReason ? ` (fallback: ${meta.backends.graph.fallbackReason})` : ""}`,
    `Vectors: ${v}${meta.backends?.vector?.fallbackReason ? ` (fallback: ${meta.backends.vector.fallbackReason})` : ""}`,
    `LLM: ${meta.llm?.enabled ? meta.llm.model : "off (rule planner)"}`,
  ].join("\n");
  return (
    <span className="chip border-emerald-500/30 text-emerald-200" title={title}>
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
      <span className="hidden md:inline">
        {g === "neo4j" ? "Neo4j" : "In-memory graph"} · {v === "mongo" ? "Atlas vectors" : "local vectors"} · {meta.llm?.enabled ? "LLM on" : "LLM off"}
      </span>
      <span className="md:hidden">{meta.llm?.enabled ? "Live · LLM on" : "Live"}</span>
    </span>
  );
};

export default function Header({ view, setView, meta, metaError }) {
  const tabs = [
    ["search", "Ask"],
    ["how", "How it works"],
    ["metrics", "Metrics"],
  ];
  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-ink-950/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3 sm:px-6">
        <button onClick={() => setView("search")} className="flex shrink-0 items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-rose-500 to-violet-600">
            <Clapperboard size={17} />
          </span>
          <span className="whitespace-nowrap text-[17px] font-bold tracking-tight">
            CineQuery <span className="text-rose-400">AI</span>
          </span>
        </button>
        <nav className="ml-2 hidden gap-1 sm:flex">
          {tabs.map(([k, label]) => (
            <button key={k} onClick={() => setView(k)} className={`tab ${view === k ? "tab-active" : ""}`}>
              {label}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex min-w-0 items-center gap-3">
          <Status meta={meta} metaError={metaError} />
          <a href="https://github.com/Miss-prachi-guptaa/CineQuery-Ai" target="_blank" rel="noreferrer" className="hidden text-zinc-500 hover:text-zinc-200 md:block" title="Source code">
            <Code size={18} />
          </a>
        </div>
      </div>
      <nav className="scrollbar-none flex gap-1 overflow-x-auto px-4 pb-2 sm:hidden">
        {tabs.map(([k, label]) => (
          <button key={k} onClick={() => setView(k)} className={`tab ${view === k ? "tab-active" : ""}`}>
            {label}
          </button>
        ))}
      </nav>
    </header>
  );
}

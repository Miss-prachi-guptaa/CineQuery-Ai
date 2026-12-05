import { lazy, Suspense, useState } from "react";
import { CornerDownRight, LoaderCircle, TriangleAlert, Zap } from "lucide-react";
import { ROUTES, fmtMs } from "../lib/ui";
import Results from "./Results";
import TraceView from "./TraceView";

const GraphView = lazy(() => import("./GraphView"));

const STATUS = {
  planning: "Planning the query…",
  retrieving: "Retrieving from graph and vectors…",
  answering: "Writing a grounded answer…",
};

const Answer = ({ text, streaming, onCite }) => {
  const parts = text.split(/(\[\d+\])/g);
  return (
    <p className="text-[16px] leading-relaxed text-zinc-100">
      {parts.map((p, i) => {
        const m = p.match(/^\[(\d+)\]$/);
        if (!m) return <span key={i}>{p.replace(/\*\*?/g, "")}</span>;
        return (
          <button key={i} onClick={() => onCite(Number(m[1]) - 1)} className="mx-0.5 rounded bg-rose-500/15 px-1.5 py-px align-[1px] text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30" title="Jump to source">
            {m[1]}
          </button>
        );
      })}
      {streaming && <span className="ml-0.5 inline-block h-4 w-[2px] animate-blink bg-rose-300 align-middle" />}
    </p>
  );
};

export default function Turn({ turn, onAsk, onEntity }) {
  const [tab, setTab] = useState("results");
  const [highlight, setHighlight] = useState(null);
  const { plan, trace, results, totals, status } = turn;
  const route = plan ? ROUTES[plan.retrieval] || ROUTES.graph : null;
  const isPath = results?.kind === "path";

  const cite = (i) => {
    setTab("results");
    setHighlight(i);
    setTimeout(() => document.getElementById(`res-${turn.id}-${i}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 30);
    setTimeout(() => setHighlight(null), 2200);
  };

  return (
    <article id={`turn-${turn.id}`} className="animate-rise scroll-mt-16 pt-8">
      <div className="flex items-start gap-3">
        {turn.followUp && <CornerDownRight size={18} className="mt-1.5 shrink-0 text-zinc-600" />}
        <h2 className="min-w-0 break-words text-xl font-bold tracking-tight sm:text-2xl">{turn.query}</h2>
      </div>

      {plan && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className={`chip ${route.color}`} title={route.desc}>
            {route.label}
            {plan.intent === "path" ? " · path" : plan.intent === "similar" ? " · similar" : plan.aggregate ? ` · ${plan.aggregate}` : ""}
          </span>
          <span className="chip" title="Who produced the plan">{trace?.planner === "llm" ? "LLM planner" : "Rule planner"}</span>
          {plan.rewrittenQuery && plan.rewrittenQuery.toLowerCase() !== turn.query.toLowerCase() && (
            <span className="chip max-w-full truncate" title="Standalone question the planner produced">
              understood as: <span className="text-zinc-100">{plan.rewrittenQuery}</span>
            </span>
          )}
          {trace?.cacheHit && <span className="chip border-emerald-500/30 text-emerald-200"><Zap size={11} /> cache hit</span>}
          {status === "done" && trace?.totalMs != null && <span className="chip">{fmtMs(trace.totalMs)}</span>}
        </div>
      )}

      <div className="card mt-4 p-4 sm:p-5">
        {turn.error ? (
          <div className="flex items-start gap-2 text-rose-300">
            <TriangleAlert size={18} className="mt-0.5 shrink-0" />
            <div>
              <div className="font-medium">The question could not be answered.</div>
              <div className="text-sm text-rose-300/80">{turn.error}</div>
            </div>
          </div>
        ) : turn.answer ? (
          <Answer text={turn.answer} streaming={status !== "done"} onCite={cite} />
        ) : (
          <div className="flex items-center gap-2 text-zinc-400">
            <LoaderCircle size={16} className="animate-spin" /> {STATUS[status] || "Working…"}
          </div>
        )}
        {trace?.warnings?.length > 0 && status === "done" && (
          <ul className="mt-3 space-y-1 border-t border-white/5 pt-3 text-xs text-amber-200/70">
            {trace.warnings.slice(0, 3).map((w) => (
              <li key={w}>⚠ {w}</li>
            ))}
          </ul>
        )}
      </div>

      {results && plan?.intent !== "out_of_scope" && (
        <div className="mt-5">
          <div className="scrollbar-none -mx-4 mb-3 flex items-center gap-1 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            {[
              ["results", isPath ? "Connection" : `Results${totals?.total ? ` · ${totals.total.toLocaleString()}` : ""}`],
              ["graph", "Graph"],
              ["trace", "How it was answered"],
            ].map(([k, label]) => (
              <button key={k} onClick={() => setTab(k)} className={`tab shrink-0 whitespace-nowrap ${tab === k ? "tab-active" : ""}`}>
                {label}
              </button>
            ))}
          </div>
          {tab === "results" && <Results turnId={turn.id} results={results} totals={totals} plan={plan} highlight={highlight} onEntity={onEntity} onAsk={onAsk} />}
          {tab === "graph" && (
            <Suspense fallback={<div className="card grid h-[460px] place-items-center text-zinc-500">Loading graph…</div>}>
              <GraphView graph={turn.graph} onEntity={onEntity} />
            </Suspense>
          )}
          {tab === "trace" && <TraceView plan={plan} trace={trace} />}
        </div>
      )}
    </article>
  );
}

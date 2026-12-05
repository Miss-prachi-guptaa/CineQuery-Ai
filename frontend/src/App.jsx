import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, streamQuery } from "./lib/api";
import Header from "./components/Header";
import Hero from "./components/Hero";
import SearchBar from "./components/SearchBar";
import Turn from "./components/Turn";
import HowItWorks from "./components/HowItWorks";
import MetricsPanel from "./components/MetricsPanel";
import EntityDrawer from "./components/EntityDrawer";

let nextId = 1;

export default function App() {
  const [meta, setMeta] = useState(null);
  const [metaError, setMetaError] = useState(null);
  const [view, setView] = useState("search");
  const [turns, setTurns] = useState([]);
  const [useLlm, setUseLlm] = useState(true);
  const [dataset, setDatasetState] = useState(() => localStorage.getItem("cq.dataset") || "real");
  const [busy, setBusy] = useState(false);
  const [entity, setEntity] = useState(null);
  const bottomRef = useRef(null);
  const abortRef = useRef(null);

  // Poll /api/meta until the backend has finished warming up.
  useEffect(() => {
    let timer;
    const load = async () => {
      try {
        const m = await getJson(`/api/meta?dataset=${dataset}`);
        setMeta(m);
        setMetaError(null);
        if (!m.ready) timer = setTimeout(load, 2500);
      } catch (e) {
        setMetaError(e.message);
        timer = setTimeout(load, 4000);
      }
    };
    load();
    return () => clearTimeout(timer);
  }, [dataset]);

  const patch = (id, fn) => setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, ...fn(t) } : t)));

  const ask = useCallback(
    async (query) => {
      const q = query.trim();
      if (!q || busy) return;
      setView("search");
      const id = nextId++;
      const history = turns
        .filter((t) => t.status === "done" && t.plan)
        .slice(-3)
        .map((t) => ({ query: t.query, rewrittenQuery: t.plan.rewrittenQuery, plan: { intent: t.plan.intent, target: t.plan.target, aggregate: t.plan.aggregate, filters: t.plan.filters } }));
      setTurns((ts) => [...ts, { id, query: q, status: "planning", answer: "", followUp: history.length > 0 }]);
      setBusy(true);
      abortRef.current = new AbortController();
      setTimeout(() => document.getElementById(`turn-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
      try {
        await streamQuery(
          { query: q, history, useLlm, dataset, signal: abortRef.current.signal },
          {
            plan: (d) => patch(id, () => ({ plan: d.plan, trace: d.trace, status: "retrieving" })),
            results: (d) => patch(id, () => ({ results: d.results, graph: d.graph, totals: d.totals, status: "answering" })),
            token: (d) => patch(id, (t) => ({ answer: t.answer + d.text })),
            done: (d) => patch(id, () => ({ trace: d.trace, answer: d.answer, status: "done" })),
            error: (d) => patch(id, () => ({ error: d.error, status: "error" })),
          }
        );
      } catch (e) {
        if (e.name !== "AbortError") patch(id, () => ({ error: e.message, status: "error" }));
      } finally {
        setBusy(false);
      }
    },
    [busy, turns, useLlm, dataset]
  );

  // Switching dataset starts a fresh conversation: follow-ups must not mix catalogs.
  const setDataset = (d) => {
    if (d === dataset) return;
    abortRef.current?.abort();
    localStorage.setItem("cq.dataset", d);
    setDatasetState(d);
    setTurns([]);
  };

  const reset = () => {
    abortRef.current?.abort();
    setTurns([]);
  };

  return (
    <div className="min-h-screen overflow-x-clip">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-40 left-1/4 h-[520px] w-[520px] rounded-full bg-rose-600/10 blur-[140px]" />
        <div className="absolute top-1/3 -right-40 h-[480px] w-[480px] rounded-full bg-violet-600/10 blur-[140px]" />
      </div>

      <Header view={view} setView={setView} meta={meta} metaError={metaError} />

      <main className="relative mx-auto max-w-6xl px-4 pb-48 sm:px-6 sm:pb-40">
        {view === "search" && (
          <>
            {turns.length === 0 && <Hero meta={meta} onAsk={ask} dataset={dataset} setDataset={setDataset} />}
            <div className="space-y-10">
              {turns.map((t) => (
                <Turn key={t.id} turn={t} onAsk={ask} onEntity={setEntity} />
              ))}
            </div>
            <div ref={bottomRef} />
          </>
        )}
        {view === "how" && <HowItWorks meta={meta} onTry={(q) => ask(q)} />}
        {view === "metrics" && <MetricsPanel />}
      </main>

      {view === "search" && (
        <SearchBar
          onAsk={ask}
          busy={busy}
          ready={meta?.ready}
          hasTurns={turns.length > 0}
          onReset={reset}
          useLlm={useLlm}
          setUseLlm={setUseLlm}
          llmAvailable={meta?.llm?.enabled}
          dataset={dataset}
          setDataset={setDataset}
          datasets={meta?.datasets}
        />
      )}

      <EntityDrawer dataset={dataset} name={entity} onClose={() => setEntity(null)} onAsk={(q) => { setEntity(null); ask(q); }} onEntity={setEntity} />
    </div>
  );
}

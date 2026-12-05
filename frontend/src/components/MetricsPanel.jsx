import { useEffect, useState } from "react";
import { getJson } from "../lib/api";
import { fmtMs } from "../lib/ui";

const Stat = ({ label, value, sub }) => (
  <div className="card p-5">
    <div className="label">{label}</div>
    <div className="mt-2 text-3xl font-bold tabular-nums">{value}</div>
    {sub && <div className="mt-1 text-xs text-zinc-500">{sub}</div>}
  </div>
);

export default function MetricsPanel() {
  const [m, setM] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    let t;
    const load = () =>
      getJson("/api/metrics")
        .then((d) => {
          setM(d);
          setErr(null);
        })
        .catch((e) => setErr(e.message))
        .finally(() => (t = setTimeout(load, 5000)));
    load();
    return () => clearTimeout(t);
  }, []);

  if (err) return <div className="card mt-12 p-6 text-rose-300">Could not load metrics: {err}</div>;
  if (!m) return <div className="mt-12 text-zinc-500">Loading…</div>;

  const stages = Object.entries(m.latencyMs).sort((a, b) => (b[1].p50 || 0) - (a[1].p50 || 0));
  const routes = Object.entries(m.routes);
  const routeTotal = routes.reduce((s, [, n]) => s + n, 0) || 1;

  return (
    <section className="animate-rise space-y-6 pt-12">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Live metrics</h1>
        <p className="mt-2 text-sm text-zinc-400">From <code className="text-zinc-300">GET /api/metrics</code> since the server started {Math.round(m.uptimeSec / 60)} min ago. Refreshes every 5 s.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Queries" value={m.requests} sub={`${m.errors} errors`} />
        <Stat label="End-to-end p50" value={fmtMs(m.latencyMs.total?.p50)} sub={`p95 ${fmtMs(m.latencyMs.total?.p95)}`} />
        <Stat label="Cache hit rate" value={`${Math.round(m.cacheHitRate * 100)}%`} sub={`${m.cacheEntries} cached answers`} />
        <Stat label="LLM tokens" value={(m.llm.promptTokens + m.llm.completionTokens).toLocaleString()} sub={`${m.llm.calls} calls · ${m.llm.failures} failed · ${m.plannerFallbacks} rule fallbacks`} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="card p-5">
          <div className="label mb-4">Latency by stage (p50 / p95)</div>
          {stages.length ? (
            <div className="space-y-2.5">
              {stages.map(([k, v]) => (
                <div key={k} className="flex items-center gap-3 text-sm">
                  <span className="w-28 shrink-0 text-zinc-400">{k}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded bg-white/5">
                    <div className="h-full rounded bg-gradient-to-r from-rose-400 to-violet-400" style={{ width: `${Math.max(1, ((v.p50 || 0) / (stages[0][1].p50 || 1)) * 100)}%` }} />
                  </div>
                  <span className="w-28 shrink-0 text-right tabular-nums text-zinc-300">{fmtMs(v.p50)} / {fmtMs(v.p95)}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-zinc-500">Ask a question to see timings.</p>
          )}
        </div>
        <div className="card p-5">
          <div className="label mb-4">Retrieval routes</div>
          {routes.length ? (
            <div className="space-y-2.5">
              {routes.map(([k, n]) => (
                <div key={k} className="flex items-center gap-3 text-sm">
                  <span className="w-20 capitalize text-zinc-400">{k}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded bg-white/5">
                    <div className="h-full rounded bg-sky-400" style={{ width: `${(n / routeTotal) * 100}%` }} />
                  </div>
                  <span className="w-10 text-right tabular-nums">{n}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-zinc-500">No queries yet.</p>
          )}
          <div className="label mb-2 mt-6">Recent queries</div>
          <ul className="space-y-1.5 text-sm">
            {m.recent.slice(0, 8).map((r, i) => (
              <li key={i} className="flex gap-2">
                <span className="min-w-0 flex-1 truncate text-zinc-300">{r.query}</span>
                <span className="shrink-0 text-xs text-zinc-500">{r.error ? "error" : `${r.route} · ${fmtMs(r.totalMs)}${r.cacheHit ? " · cached" : ""}`}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

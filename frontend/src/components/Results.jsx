import { Trophy, Sparkles, ArrowRight } from "lucide-react";
import { posterStyle, initials, TYPE_COLORS } from "../lib/ui";

const PersonLink = ({ name, onEntity, className = "" }) => (
  <button onClick={() => onEntity(name)} className={`hover:text-white hover:underline ${className}`}>
    {name}
  </button>
);

const MovieCard = ({ m, idx, id, highlight, onEntity, onAsk }) => (
  <div id={id} className={`card flex gap-3 p-3 transition sm:gap-4 sm:p-3.5 ${highlight ? "border-rose-400/70 ring-2 ring-rose-400/40" : "hover:border-white/15"}`}>
    {m.poster ? (
      <div className="relative h-32 w-[84px] shrink-0 sm:h-36 sm:w-24 overflow-hidden rounded-xl bg-ink-800">
        <img src={m.poster} alt={`${m.title} poster`} loading="lazy" className="h-full w-full object-cover" />
        <span className="absolute left-1.5 top-1.5 rounded bg-black/60 px-1.5 text-[10px] font-semibold text-white/90">{idx + 1}</span>
      </div>
    ) : (
      <div className="relative flex h-36 w-24 shrink-0 flex-col justify-end overflow-hidden rounded-xl p-2" style={posterStyle(m)}>
        <span className="absolute left-1.5 top-1.5 rounded bg-black/50 px-1.5 text-[10px] font-semibold text-white/80">{idx + 1}</span>
        <span className="text-[13px] font-bold leading-tight text-white drop-shadow">{m.title}</span>
        <span className="text-[10px] text-white/70">{m.genres?.[0]}</span>
      </div>
    )}
    <div className="min-w-0 flex-1">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold leading-snug">{m.title}</div>
          <div className="mt-0.5 flex items-center gap-2 text-xs text-zinc-500">
            {m.year && <span>{m.year}</span>}
            {m.rating != null && <span className="text-amber-200/80">★ {m.rating}</span>}
            {m.source === "synthetic" && <span className="rounded border border-white/10 px-1 text-[10px] uppercase tracking-wide">synthetic</span>}
          </div>
        </div>
        {m.awards?.length > 0 && (
          <span className="chip shrink-0 border-amber-400/30 text-amber-200" title={m.awards.map((a) => `${a.name} ${a.category || ""}`).join("\n")}>
            <Trophy size={11} /> {m.awards.length}
          </span>
        )}
      </div>
      <div className="mt-0.5 text-sm text-zinc-400">
        dir. <PersonLink name={m.director} onEntity={onEntity} className="text-amber-200/90" />
      </div>
      {m.overview && <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-zinc-400">{m.overview}</p>}
      <div className="mt-1.5 line-clamp-2 text-xs text-zinc-400">
        {m.actors?.map((a, i) => (
          <span key={a}>
            {i > 0 && ", "}
            <PersonLink name={a} onEntity={onEntity} className="text-sky-200/90" />
          </span>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {m.genres?.map((g) => <span key={g} className="chip border-violet-400/20 text-violet-200">{g}</span>)}
        {m.themes?.slice(0, 3).map((t) => <span key={t} className="chip border-emerald-400/20 text-emerald-200">{t}</span>)}
      </div>
      {m.score !== undefined && (
        <div className="mt-2 flex items-center gap-2 text-[11px] text-zinc-500">
          <span className="h-1 w-20 overflow-hidden rounded bg-white/10">
            <span className="block h-full bg-gradient-to-r from-sky-400 to-violet-400" style={{ width: `${Math.max(4, Math.min(100, ((m.score + 0.1) / 0.8) * 100))}%` }} />
          </span>
          cosine similarity {m.score.toFixed(2)}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
        {m.why?.filter((w) => !w.startsWith("Semantic")).map((w) => (
          <span key={w} className="text-zinc-500">✓ {w}</span>
        ))}
        <button onClick={() => onAsk(`Movies like ${m.title}`)} className="ml-auto flex items-center gap-1 text-zinc-400 hover:text-rose-200">
          <Sparkles size={11} /> More like this
        </button>
      </div>
    </div>
  </div>
);

const EntityRow = ({ e, idx, id, max, highlight, onEntity }) => {
  const isPerson = e.kind === "actor" || e.kind === "director";
  return (
    <div id={id} className={`card flex items-center gap-3 p-3 transition ${highlight ? "border-rose-400/70 ring-2 ring-rose-400/40" : ""}`}>
      <span className="w-5 text-right text-xs text-zinc-500">{idx + 1}</span>
      {isPerson ? (
        e.image ? (
          <img src={e.image} alt="" loading="lazy" className="h-11 w-11 shrink-0 rounded-full object-cover" />
        ) : (
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-sm font-semibold" style={{ background: `${TYPE_COLORS[e.kind]}33`, color: TYPE_COLORS[e.kind] }}>
            {initials(e.name)}
          </span>
        )
      ) : (
        <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: TYPE_COLORS[e.kind] }} />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-2">
          {isPerson ? <PersonLink name={e.name} onEntity={onEntity} className="font-medium" /> : <span className="font-medium">{e.name}</span>}
          <span className="text-xs capitalize text-zinc-500">{e.kind}</span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded bg-white/5">
          <div className="h-full rounded" style={{ width: `${(e.count / max) * 100}%`, background: TYPE_COLORS[e.kind] }} />
        </div>
      </div>
      <span className="w-20 text-right text-sm tabular-nums text-zinc-300">
        {e.count} <span className="text-xs text-zinc-500">movie{e.count === 1 ? "" : "s"}</span>
      </span>
    </div>
  );
};

const PathView = ({ results, onEntity, onAsk, plan }) => {
  if (!results.steps.length) return <div className="card p-6 text-zinc-400">No connection found in the graph.</div>;
  const hops = Math.floor(results.steps.length / 2);
  return (
    <div className="card p-4 sm:p-6">
      <div className="label mb-4">Shortest path · {hops} hop{hops === 1 ? "" : "s"}</div>
      <div className="flex flex-wrap items-center gap-2">
        {results.steps.map((s, i) => (
          <div key={`${s.name}-${i}`} className="flex items-center gap-2">
            {s.type === "movie" ? (
              <span className="chip border-rose-400/30 px-3 py-1 text-sm text-rose-200">🎬 {s.name}</span>
            ) : (
              <button onClick={() => onEntity(s.name)} className="rounded-xl border px-3 py-1.5 text-sm font-semibold" style={{ borderColor: `${TYPE_COLORS[s.type]}66`, color: TYPE_COLORS[s.type] }}>
                {s.name}
                <span className="ml-1.5 text-[10px] font-normal uppercase text-zinc-500">{s.type}</span>
              </button>
            )}
            {i < results.steps.length - 1 && <ArrowRight size={14} className="text-zinc-600" />}
          </div>
        ))}
      </div>
      <div className="mt-5 text-sm text-zinc-400">
        They share <span className="font-semibold text-zinc-100">{results.sharedMovies.length}</span> movies directly
        {results.sharedMovies.length > 0 && <>: {results.sharedMovies.slice(0, 8).join(", ")}{results.sharedMovies.length > 8 ? "…" : ""}</>}
      </div>
      {plan?.path && results.sharedMovies.length > 0 && (
        <button onClick={() => onAsk(`Movies with both ${plan.path.from} and ${plan.path.to}`)} className="btn mt-4 border border-white/10 hover:bg-white/5">
          Show their shared movies <ArrowRight size={14} />
        </button>
      )}
    </div>
  );
};

export default function Results({ turnId, results, totals, plan, highlight, onEntity, onAsk }) {
  if (results.kind === "count")
    return (
      <div className="card p-8 text-center">
        <div className="text-6xl font-extrabold tabular-nums">{results.count.toLocaleString()}</div>
        <div className="mt-2 text-zinc-400">matching movies</div>
      </div>
    );
  if (results.kind === "path") return <PathView results={results} onEntity={onEntity} onAsk={onAsk} plan={plan} />;

  const items = results.items || [];
  if (!items.length) return <div className="card p-6 text-zinc-400">Nothing in the catalog matches. Try removing a filter or rephrasing.</div>;
  const max = Math.max(...items.map((i) => i.count || 0), 1);
  const shown = items.length;

  return (
    <div>
      {totals?.total > shown && (
        <div className="mb-3 text-xs text-zinc-500">
          Showing top {shown} of {totals.total.toLocaleString()}
          {plan.retrieval !== "graph" ? " · ranked by semantic similarity" : ""}
        </div>
      )}
      <div className={items[0].kind === "movie" ? "grid grid-cols-1 gap-3 md:grid-cols-2" : "grid grid-cols-1 gap-2 md:grid-cols-2"}>
        {items.map((it, i) =>
          it.kind === "movie" ? (
            <MovieCard key={it.title} m={it} idx={i} id={`res-${turnId}-${i}`} highlight={highlight === i} onEntity={onEntity} onAsk={onAsk} />
          ) : (
            <EntityRow key={it.name} e={it} idx={i} id={`res-${turnId}-${i}`} max={max} highlight={highlight === i} onEntity={onEntity} />
          )
        )}
      </div>
    </div>
  );
}

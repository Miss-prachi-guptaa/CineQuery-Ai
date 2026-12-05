import { useEffect, useState } from "react";
import { X, Route, Film } from "lucide-react";
import { getJson } from "../lib/api";
import { TYPE_COLORS, initials } from "../lib/ui";

export default function EntityDrawer({ name, dataset, onClose, onAsk, onEntity }) {
  // Keyed by name so a stale response for a previous entity is never shown.
  const [loaded, setLoaded] = useState({ name: null, data: null, err: null });

  useEffect(() => {
    if (!name) return;
    let live = true;
    getJson(`/api/entity?name=${encodeURIComponent(name)}&dataset=${dataset}`)
      .then((data) => live && setLoaded({ name, data, err: null }))
      .catch((e) => live && setLoaded({ name, data: null, err: e.message }));
    return () => {
      live = false;
    };
  }, [name, dataset]);
  const data = loaded.name === name ? loaded.data : null;
  const err = loaded.name === name ? loaded.err : null;

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!name) return null;
  const color = TYPE_COLORS[data?.kind] || "#999";
  const maxG = Math.max(...(data?.genres || []).map((g) => g.count), 1);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <aside className="scrollbar-thin h-full w-full max-w-md overflow-y-auto border-l border-white/10 bg-ink-900 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6 animate-rise" onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} className="float-right text-zinc-500 hover:text-white" aria-label="Close">
          <X size={20} />
        </button>
        {err && <p className="text-rose-300">{err}</p>}
        {!data && !err && <p className="text-zinc-500">Loading {name}…</p>}
        {data && (
          <>
            <div className="flex items-center gap-4">
              {data.image ? (
                <img src={data.image} alt="" className="h-20 w-20 rounded-2xl object-cover" />
              ) : (
                <span className="grid h-20 w-20 place-items-center rounded-2xl text-2xl font-bold" style={{ background: `${color}22`, color }}>
                  {initials(data.name)}
                </span>
              )}
              <div>
                <div className="text-xl font-bold">{data.name}</div>
                <div className="text-sm capitalize" style={{ color }}>{data.kind}</div>
                <div className="mt-1 text-xs text-zinc-500">
                  {data.movieCount} movies · {data.oscarWins} award wins in catalog
                </div>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-2">
              <button onClick={() => onAsk(data.kind === "director" ? `Movies directed by ${data.name}` : `Movies starring ${data.name}`)} className="btn justify-center border border-white/10 hover:bg-white/5">
                <Film size={14} /> Their movies
              </button>
              <button onClick={() => onAsk(data.kind === "director" ? `Which actors worked most with ${data.name}?` : `Who are ${data.name}'s most frequent co-stars?`)} className="btn justify-center border border-white/10 hover:bg-white/5">
                <Route size={14} /> Top collaborators
              </button>
            </div>

            <div className="label mb-2 mt-7">Most frequent collaborators</div>
            <ul className="space-y-1">
              {data.topCollaborators.map((c) => (
                <li key={c.name} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-white/5">
                  <span className="h-2 w-2 rounded-full" style={{ background: TYPE_COLORS[c.role] }} />
                  <button onClick={() => onEntity(c.name)} className="flex-1 text-left hover:underline">
                    {c.name}
                  </button>
                  <span className="text-xs tabular-nums text-zinc-500">{c.count} together</span>
                  <button onClick={() => onAsk(`How is ${data.name} connected to ${c.name}?`)} className="text-xs text-zinc-500 hover:text-rose-200" title="Ask for the connection">
                    path →
                  </button>
                </li>
              ))}
            </ul>

            <div className="label mb-2 mt-7">Genres</div>
            <div className="space-y-1.5">
              {data.genres.map((g) => (
                <div key={g.name} className="flex items-center gap-2 text-sm">
                  <span className="w-36 shrink-0 truncate text-zinc-400">{g.name}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded bg-white/5">
                    <div className="h-full rounded" style={{ width: `${(g.count / maxG) * 100}%`, background: TYPE_COLORS.genre }} />
                  </div>
                  <span className="w-6 text-right text-xs tabular-nums text-zinc-500">{g.count}</span>
                </div>
              ))}
            </div>
            {data.image && <p className="mt-8 text-[11px] text-zinc-600">Photo: TMDB. Counts cover the selected dataset only{dataset !== "real" ? "; synthetic movies are not real credits" : ""}.</p>}
          </>
        )}
      </aside>
    </div>
  );
}

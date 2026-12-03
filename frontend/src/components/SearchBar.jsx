import { useState } from "react";
import { ArrowUp, LoaderCircle, RotateCcw } from "lucide-react";
import DatasetSwitch from "./DatasetSwitch";

export default function SearchBar({ onAsk, busy, ready, hasTurns, onReset, useLlm, setUseLlm, llmAvailable, dataset, setDataset, datasets }) {
  const [q, setQ] = useState("");
  const submit = (e) => {
    e.preventDefault();
    if (!q.trim() || busy || !ready) return;
    onAsk(q);
    setQ("");
  };
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-ink-950 via-ink-950/95 to-transparent pb-5 pt-10">
      <form onSubmit={submit} className="mx-auto max-w-3xl px-4">
        <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-ink-800/90 p-2 shadow-2xl shadow-black/50 backdrop-blur-xl focus-within:border-rose-400/40">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={300}
            autoFocus
            placeholder={hasTurns ? "Ask a follow-up… e.g. “only the Oscar winners”" : "Ask anything about movies, actors, directors, genres, themes…"}
            className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-[15px] outline-none placeholder:text-zinc-500"
            aria-label="Your question"
          />
          <button
            type="submit"
            disabled={busy || !ready || !q.trim()}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-rose-500 to-violet-600 transition hover:brightness-110 disabled:opacity-40"
            aria-label="Ask"
          >
            {busy ? <LoaderCircle size={18} className="animate-spin" /> : <ArrowUp size={18} />}
          </button>
        </div>
        <div className="mt-2 flex items-center justify-between px-1 text-xs text-zinc-500">
          <label className="flex cursor-pointer items-center gap-2" title="Turn off to see the deterministic rule-based fallback planner that runs when the LLM is down or rate-limited">
            <input type="checkbox" className="accent-rose-500" checked={useLlm && llmAvailable !== false} disabled={llmAvailable === false} onChange={(e) => setUseLlm(e.target.checked)} />
            LLM planner {llmAvailable === false ? "(no API key: rule-based planner active)" : useLlm ? "on" : "off · rule-based fallback"}
          </label>
          <DatasetSwitch dataset={dataset} setDataset={setDataset} datasets={datasets} compact />
          {hasTurns && (
            <button type="button" onClick={onReset} className="flex items-center gap-1 hover:text-zinc-200">
              <RotateCcw size={12} /> New conversation
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

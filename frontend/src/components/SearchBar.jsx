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
    <div className="fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-ink-950 via-ink-950/95 to-transparent pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-8 sm:pb-5 sm:pt-10">
      <form onSubmit={submit} className="mx-auto max-w-3xl px-3 sm:px-4">
        <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-ink-800/90 p-2 shadow-2xl shadow-black/50 backdrop-blur-xl focus-within:border-rose-400/40">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={300}
            autoFocus
            placeholder={hasTurns ? "Ask a follow-up… e.g. “only the Oscar winners”" : "Ask about movies, actors, directors…"}
            className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-base outline-none placeholder:text-zinc-500 sm:text-[15px]"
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
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-1 text-xs text-zinc-500">
          <label className="flex cursor-pointer items-center gap-2" title="Turn off to see the deterministic rule-based fallback planner that runs when the LLM is down or rate-limited">
            <input type="checkbox" className="accent-rose-500" checked={useLlm && llmAvailable !== false} disabled={llmAvailable === false} onChange={(e) => setUseLlm(e.target.checked)} />
            <span className="hidden sm:inline">LLM planner</span>
            <span className="sm:hidden">LLM</span>{" "}
            {llmAvailable === false ? (
              <>
                <span className="hidden sm:inline">(no API key: rule-based planner active)</span>
                <span className="sm:hidden">off</span>
              </>
            ) : useLlm ? (
              "on"
            ) : (
              <>
                off<span className="hidden sm:inline"> · rule-based fallback</span>
              </>
            )}
          </label>
          <DatasetSwitch dataset={dataset} setDataset={setDataset} datasets={datasets} compact />
          {hasTurns && (
            <button type="button" onClick={onReset} className="flex items-center gap-1 hover:text-zinc-200">
              <RotateCcw size={12} /> New<span className="hidden sm:inline"> conversation</span>
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

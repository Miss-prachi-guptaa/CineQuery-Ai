const OPTIONS = [
  ["real", "Real movies", "566 real movies from TMDB, incl. recent releases"],
  ["synthetic", "Synthetic", "1,000 generated movies extracted from the PDF"],
  ["all", "Both", "Both datasets together"],
];

export default function DatasetSwitch({ dataset, setDataset, datasets, compact = false }) {
  return (
    <div className={`inline-flex rounded-lg border border-white/10 bg-white/[0.03] p-0.5 ${compact ? "text-[11px]" : "text-xs"}`} role="radiogroup" aria-label="Dataset">
      {OPTIONS.map(([k, label, desc]) => (
        <button
          key={k}
          role="radio"
          aria-checked={dataset === k}
          onClick={() => setDataset(k)}
          title={datasets?.[k] ? `${datasets[k].movies.toLocaleString()} movies · ${desc}` : desc}
          className={`rounded-md px-2.5 py-1 transition ${dataset === k ? "bg-white/15 text-white" : "text-zinc-400 hover:text-zinc-200"}`}
        >
          {label}
          {!compact && datasets?.[k] && <span className="ml-1 text-zinc-500">{datasets[k].movies.toLocaleString()}</span>}
        </button>
      ))}
    </div>
  );
}

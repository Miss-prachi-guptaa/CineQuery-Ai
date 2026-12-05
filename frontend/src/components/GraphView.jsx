import { useEffect, useMemo, useRef, useState } from "react";
import ForceGraph2D from "react-force-graph-2d";
import { TYPE_COLORS } from "../lib/ui";

const LEGEND = [
  ["movie", "Movie"],
  ["director", "Director"],
  ["actor", "Actor"],
  ["genre", "Genre"],
  ["theme", "Theme"],
];

export default function GraphView({ graph, onEntity }) {
  const wrap = useRef(null);
  const fg = useRef(null);
  const [width, setWidth] = useState(800);
  const [hover, setHover] = useState(null);

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);

  // react-force-graph mutates node objects, so give it its own copy.
  const data = useMemo(() => ({ nodes: (graph?.nodes || []).map((n) => ({ ...n })), links: (graph?.links || []).map((l) => ({ ...l })) }), [graph]);

  const neighbors = useMemo(() => {
    const m = new Map();
    for (const l of graph?.links || []) {
      const s = l.source.id ?? l.source;
      const t = l.target.id ?? l.target;
      if (!m.has(s)) m.set(s, new Set());
      if (!m.has(t)) m.set(t, new Set());
      m.get(s).add(t);
      m.get(t).add(s);
    }
    return m;
  }, [graph]);

  useEffect(() => {
    fg.current?.d3Force("charge")?.strength(-160);
    const t = setTimeout(() => {
      fg.current?.zoomToFit(400, 50);
      // Small graphs would otherwise be zoomed in until nodes look huge.
      setTimeout(() => fg.current && fg.current.zoom() > 2.2 && fg.current.zoom(2.2, 300), 450);
    }, 700);
    return () => clearTimeout(t);
  }, [data]);

  if (!data.nodes.length) return <div className="card p-6 text-zinc-400">No graph for this answer.</div>;

  const isLit = (id) => !hover || hover === id || neighbors.get(hover)?.has(id);

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-white/5 px-4 py-2.5 text-xs text-zinc-400">
        {LEGEND.map(([k, label]) => (
          <span key={k} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: TYPE_COLORS[k] }} /> {label}
          </span>
        ))}
        <span className="ml-auto text-zinc-500">{data.nodes.length} nodes · {data.links.length} edges · <span className="hidden sm:inline">drag, zoom, </span>tap a person</span>
      </div>
      <div ref={wrap} className="h-[360px] sm:h-[480px] bg-[radial-gradient(circle_at_center,#14141f,#09090e)]">
        <ForceGraph2D
          ref={fg}
          graphData={data}
          width={width}
          height={width < 640 ? 360 : 480}
          backgroundColor="rgba(0,0,0,0)"
          cooldownTicks={120}
          linkColor={(l) => (isLit(l.source.id ?? l.source) && isLit(l.target.id ?? l.target) ? (l.type === "PATH" ? "#f43f5e" : "rgba(255,255,255,0.18)") : "rgba(255,255,255,0.04)")}
          linkWidth={(l) => (l.type === "PATH" ? 2.5 : l.weight ? Math.min(6, 0.6 + l.weight / 6) : 1)}
          linkDirectionalParticles={(l) => (l.type === "PATH" ? 2 : 0)}
          linkDirectionalParticleWidth={2.5}
          onNodeHover={(n) => setHover(n?.id || null)}
          onNodeClick={(n) => (n.type === "actor" || n.type === "director") && onEntity(n.label)}
          nodeLabel={(n) => `${n.label} (${n.type})${n.count ? ` · ${n.count} movies` : ""}${n.score ? ` · ${(n.score * 100).toFixed(0)}% match` : ""}`}
          nodeCanvasObject={(n, ctx, scale) => {
            const r = n.focus ? 9 : n.type === "movie" ? 5 : n.count ? 4 + Math.min(8, n.count / 4) : 6;
            const lit = isLit(n.id);
            ctx.globalAlpha = lit ? 1 : 0.15;
            ctx.beginPath();
            ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
            ctx.fillStyle = TYPE_COLORS[n.type] || "#999";
            ctx.fill();
            if (n.focus) {
              ctx.lineWidth = 2 / scale;
              ctx.strokeStyle = "#fff";
              ctx.stroke();
            }
            const showLabel = n.focus || n.type !== "movie" || scale > 2.2 || hover === n.id;
            if (showLabel) {
              const fs = Math.max(10 / scale, 2.5);
              ctx.font = `${n.focus ? 600 : 400} ${fs}px Inter, sans-serif`;
              ctx.textAlign = "center";
              ctx.fillStyle = "rgba(255,255,255,0.88)";
              ctx.fillText(n.label, n.x, n.y + r + fs + 1);
            }
            ctx.globalAlpha = 1;
          }}
          nodePointerAreaPaint={(n, color, ctx) => {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(n.x, n.y, 10, 0, 2 * Math.PI);
            ctx.fill();
          }}
        />
      </div>
    </div>
  );
}

// Shared visual vocabulary: one colour per node type, used by cards, legend and graph.
export const TYPE_COLORS = {
  movie: "#f43f5e",
  director: "#f59e0b",
  actor: "#38bdf8",
  genre: "#a78bfa",
  theme: "#34d399",
  person: "#38bdf8",
};

export const ROUTES = {
  graph: { label: "Graph", color: "text-amber-300 border-amber-400/30 bg-amber-400/10", desc: "Exact facts from the knowledge graph (Cypher)" },
  vector: { label: "Semantic", color: "text-sky-300 border-sky-400/30 bg-sky-400/10", desc: "Meaning-based search over movie embeddings" },
  hybrid: { label: "Hybrid", color: "text-violet-300 border-violet-400/30 bg-violet-400/10", desc: "Graph filters, then semantic re-ranking" },
  none: { label: "Out of scope", color: "text-zinc-300 border-zinc-400/30 bg-zinc-400/10", desc: "Not a movie question" },
};

const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

// The catalog is synthetic ("Movie 0042"), so instead of fetching a wrong poster
// we draw a deterministic one from the movie's genre and title.
const GENRE_HUES = {
  "Sci-Fi": 200, Horror: 0, Romance: 330, Drama: 30, Thriller: 260, "Psychological Thriller": 280,
  Crime: 15, Action: 20, Adventure: 140, Fantasy: 290, Mystery: 230,
};
export const posterStyle = (movie) => {
  const h = GENRE_HUES[movie.genres?.[0]] ?? hash(movie.title) % 360;
  const h2 = (h + 40 + (hash(movie.title) % 60)) % 360;
  const angle = hash(movie.title) % 180;
  return {
    backgroundImage: `radial-gradient(circle at ${20 + (hash(movie.title) % 60)}% 20%, hsla(${h2},90%,65%,.55), transparent 55%), linear-gradient(${angle}deg, hsl(${h},70%,22%), hsl(${h2},60%,10%))`,
  };
};

export const initials = (name = "") =>
  name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

export const fmtMs = (ms) => (ms == null ? "–" : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);

// Text that represents a movie in embedding space. Works with both the raw
// movies.json shape (genre) and the normalized catalog shape (genres).
export const buildEmbeddingText = (movie) => {
  const genres = movie.genres || (Array.isArray(movie.genre) ? movie.genre : [movie.genre].filter(Boolean));
  const awards = (movie.awards || [])
    .map((a) => (typeof a === "string" ? a : [a.name, a.category].filter(Boolean).join(" ")))
    .filter(Boolean);
  return [
    `Movie: ${movie.title}${movie.year ? ` (${movie.year})` : ""}`,
    ...(movie.overview ? [`Plot: ${movie.overview}`] : []),
    `Genre: ${genres.join(", ")}`,
    `Themes: ${(movie.themes || []).join(", ")}`,
    `Director: ${movie.director}`,
    `Cast: ${(movie.actors || []).join(", ")}`,
    awards.length ? `Awards: ${awards.join(", ")}` : "Awards: none",
  ].join("\n");
};

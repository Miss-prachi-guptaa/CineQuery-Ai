// Shared filter semantics so every backend returns the same answer:
//   directors: ANY of them   (a movie has one director)
//   actors:    ALL of them   ("movies with Bale and Hardy")
//   genres:    ANY of them   ("horror or thriller")
//   themes:    ALL of them   ("about time and memory")
//   titles:    ANY of them
//   award / awardCategory: movie won at least one matching award
//   yearFrom / yearTo: inclusive release-year range (movies without a year never match)
//   sources: dataset scope ("tmdb" real movies, "synthetic" PDF movies)

export const movieMatches = (m, f) => {
  if (f.sources && !f.sources.includes(m.source)) return false;
  if (f.yearFrom && !(m.year >= f.yearFrom)) return false;
  if (f.yearTo && !(m.year && m.year <= f.yearTo)) return false;
  if (f.directors.length && !f.directors.includes(m.director)) return false;
  if (f.actors.length && !f.actors.every((a) => m.actors.includes(a))) return false;
  if (f.genres.length && !f.genres.some((g) => m.genres.includes(g))) return false;
  if (f.themes.length && !f.themes.every((t) => m.themes.includes(t))) return false;
  if (f.titles.length && !f.titles.includes(m.title)) return false;
  if (f.award && !m.awards.some((a) => a.name === f.award && (!f.awardCategory || a.category === f.awardCategory))) return false;
  return true;
};

// Which values of the target dimension does a movie contribute, and which
// ones should be hidden because the user filtered on them ("co-stars of X" excludes X).
export const projectTarget = (m, target, f) => {
  switch (target) {
    case "actors":
      return m.actors.filter((a) => !f.actors.includes(a));
    case "directors":
      return f.directors.length ? [] : [m.director];
    case "genres":
      return m.genres.filter((g) => !f.genres.includes(g));
    case "themes":
      return m.themes.filter((t) => !f.themes.includes(t));
    default:
      return [];
  }
};

// Result order for movie lists. Default "popular" = most TMDB votes first;
// synthetic movies have no votes and fall back to title order.
export const sortMovies = (movies, sort) => {
  const key = {
    rating: (m) => [-(m.rating ?? -1), -(m.votes ?? 0)],
    newest: (m) => [-(m.year ?? 0), -(m.votes ?? 0)],
    oldest: (m) => [m.year ?? 9999, -(m.votes ?? 0)],
  }[sort] || ((m) => [-(m.votes ?? 0), 0]);
  return [...movies].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka[0] - kb[0] || ka[1] - kb[1] || a.title.localeCompare(b.title);
  });
};

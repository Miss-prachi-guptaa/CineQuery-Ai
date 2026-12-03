// Shared filter semantics so every backend returns the same answer:
//   directors: ANY of them   (a movie has one director)
//   actors:    ALL of them   ("movies with Bale and Hardy")
//   genres:    ANY of them   ("horror or thriller")
//   themes:    ALL of them   ("about time and memory")
//   titles:    ANY of them
//   award / awardCategory: movie won at least one matching award

export const movieMatches = (m, f) => {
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

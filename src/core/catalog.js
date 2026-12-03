// Catalog: the in-process source of truth, loaded from one or more JSON files
// (the synthetic PDF extraction and real movies from TMDB). Used for
// (1) the vocabulary given to the LLM planner (schema-aware prompting),
// (2) resolving fuzzy entity names ("nolan" -> "Christopher Nolan"),
// (3) hydrating results returned by any backend.

import fs from "fs";
import { config } from "../config/env.js";

// Which movie sources each dataset option covers.
export const DATASETS = {
  real: ["tmdb"],
  synthetic: ["synthetic"],
  all: ["tmdb", "synthetic"],
};
export const DEFAULT_DATASET = "real";

const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // é -> e
    .replace(/[“”"']/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const normalizeAward = (a) => {
  if (!a) return null;
  if (typeof a === "string") {
    const m = a.match(/^(.+?)\s*\((.+)\)$/);
    return m ? { name: m[1].trim(), category: m[2].trim() } : { name: a.trim(), category: null };
  }
  if (a.name && !a.category) {
    const m = a.name.match(/^(.+?)\s*\((.+)\)$/);
    if (m) return { name: m[1].trim(), category: m[2].trim() };
  }
  return { name: a.name || null, category: a.category || null };
};

// Datasets spell the same person differently ("Bong Joon-ho" vs "Bong Joon Ho").
// Merge names that differ only in case, accents or punctuation, keeping the
// most frequent spelling, so a person is one graph node across datasets.
const personKey = (s) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const unifyPeople = (movies) => {
  const counts = new Map(); // key -> Map(spelling -> n)
  for (const m of movies)
    for (const p of [m.director, ...m.actors]) {
      if (!p) continue;
      const k = personKey(p);
      if (!counts.has(k)) counts.set(k, new Map());
      counts.get(k).set(p, (counts.get(k).get(p) || 0) + 1);
    }
  const canon = new Map();
  for (const [k, spellings] of counts) canon.set(k, [...spellings].sort((a, b) => b[1] - a[1])[0][0]);
  const fix = (p) => (p ? canon.get(personKey(p)) || p : p);
  for (const m of movies) {
    m.director = fix(m.director);
    m.actors = [...new Set(m.actors.map(fix))];
  }
  return movies;
};

export const normalizeMovie = (m) => ({
  title: m.title,
  director: m.director,
  actors: m.actors || [],
  genres: Array.isArray(m.genre) ? m.genre : m.genre ? [m.genre] : m.genres || [],
  themes: m.themes || [],
  awards: (m.awards || []).map(normalizeAward).filter((a) => a && a.name && a.name !== "None"),
  year: m.year || null,
  source: m.source || "synthetic",
  ...(m.overview ? { overview: m.overview } : {}),
  ...(m.rating != null ? { rating: m.rating } : {}),
  ...(m.votes != null ? { votes: m.votes } : {}),
  ...(m.poster ? { poster: m.poster } : {}),
  ...(m.tmdbId ? { tmdbId: m.tmdbId } : {}),
});

// Extra spellings people actually type.
const ALIASES = {
  genre: {
    "sci fi": "Sci-Fi", scifi: "Sci-Fi", "science fiction": "Sci-Fi",
    "psycho thriller": "Psychological Thriller", psychological: "Psychological Thriller",
    romantic: "Romance", "rom com": "Romance", romcom: "Romance", scary: "Horror", fantastical: "Fantasy",
    "crime thriller": "Crime", animated: "Animation", cartoon: "Animation", funny: "Comedy", comedies: "Comedy",
    "war movie": "War", musical: "Music", "western movie": "Western",
  },
  person: {
    leo: "Leonardo DiCaprio", "di caprio": "Leonardo DiCaprio", pta: "Paul Thomas Anderson", denzel: "Denzel Washington",
    scarjo: "Scarlett Johansson", bong: "Bong Joon-ho", cuaron: "Alfonso Cuarón", tarantino: "Quentin Tarantino",
  },
};

const levenshtein = (a, b) => {
  if (a === b) return 0;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
};

const similarity = (a, b) => 1 - levenshtein(a, b) / Math.max(a.length, b.length, 1);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const uniq = (arr) => [...new Set(arr)].sort();

class Catalog {
  constructor(movies) {
    this.movies = unifyPeople(movies.map(normalizeMovie));
    this.byTitle = new Map(this.movies.map((m) => [m.title, m]));
    this.titleIndex = new Map(); // normalized title (and "title year") -> title
    for (const m of this.movies) {
      const base = norm(m.title.replace(/\s*\(\d{4}\)$/, ""));
      if (!this.titleIndex.has(base) || (this.byTitle.get(this.titleIndex.get(base)).votes || 0) < (m.votes || 0)) this.titleIndex.set(base, m.title);
      if (m.year) this.titleIndex.set(`${base} ${m.year}`, m.title);
      this.titleIndex.set(norm(m.title), m.title);
    }

    // Per-person counts: how often they directed / acted, per source.
    this.people = new Map();
    const bump = (name, role, source) => {
      if (!this.people.has(name)) this.people.set(name, { directed: 0, acted: 0, sources: new Set() });
      const p = this.people.get(name);
      p[role]++;
      p.sources.add(source);
    };
    for (const m of this.movies) {
      bump(m.director, "directed", m.source);
      for (const a of m.actors) bump(a, "acted", m.source);
    }

    this.vocab = {
      director: uniq(this.movies.map((m) => m.director)),
      actor: uniq(this.movies.flatMap((m) => m.actors)),
      genre: uniq(this.movies.flatMap((m) => m.genres)),
      theme: uniq(this.movies.flatMap((m) => m.themes)),
      award: uniq(this.movies.flatMap((m) => m.awards.map((a) => a.name))),
      awardCategory: uniq(this.movies.flatMap((m) => m.awards.map((a) => a.category)).filter(Boolean)),
    };
    this.vocab.person = uniq([...this.people.keys()]);
    this.surfaces = this.buildSurfaces();
  }

  moviesIn(sources) {
    return sources ? this.movies.filter((m) => sources.includes(m.source)) : this.movies;
  }

  statsFor(sources) {
    const ms = this.moviesIn(sources);
    const years = ms.map((m) => m.year).filter(Boolean);
    return {
      movies: ms.length,
      directors: new Set(ms.map((m) => m.director)).size,
      actors: new Set(ms.flatMap((m) => m.actors)).size,
      genres: new Set(ms.flatMap((m) => m.genres)).size,
      themes: new Set(ms.flatMap((m) => m.themes)).size,
      awardWins: ms.reduce((n, m) => n + m.awards.length, 0),
      yearFrom: years.length ? Math.min(...years) : null,
      yearTo: years.length ? Math.max(...years) : null,
    };
  }

  get stats() {
    return this.statsFor(null);
  }

  /** Most prolific people in a dataset, for the planner prompt. */
  topPeople(sources, role, n) {
    const key = role === "director" ? "director" : "actors";
    const counts = new Map();
    for (const m of this.moviesIn(sources))
      for (const p of key === "director" ? [m.director] : m.actors) counts.set(p, (counts.get(p) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([p]) => p);
  }

  /** Main role of a person: what they do most often in the catalog. */
  roleOf(name) {
    const p = this.people.get(name);
    if (!p) return null;
    return p.directed >= p.acted ? "director" : "actor";
  }

  hasRole(name, role) {
    const p = this.people.get(name);
    return Boolean(p && (role === "director" ? p.directed : p.acted));
  }

  popularity(name) {
    const p = this.people.get(name);
    return p ? p.directed + p.acted : 0;
  }

  resolveTitle(input) {
    if (!input) return null;
    if (this.byTitle.has(input)) return input;
    const m = String(input).match(/^\s*movie\s*#?\s*0*(\d{1,4})\s*$/i);
    if (m) {
      const t = `Movie ${m[1].padStart(4, "0")}`;
      if (this.byTitle.has(t)) return t;
    }
    const n = norm(input);
    if (this.titleIndex.has(n)) return this.titleIndex.get(n);
    const noThe = n.replace(/^the /, "");
    for (const k of [noThe, `the ${noThe}`]) if (this.titleIndex.has(k)) return this.titleIndex.get(k);
    // typo tolerance for longer titles only ("interstelar" -> "Interstellar")
    if (n.length >= 6) {
      let best = null;
      for (const [k, t] of this.titleIndex) {
        if (Math.abs(k.length - n.length) > 3) continue;
        const s = similarity(k, n);
        if (s >= 0.86 && (!best || s > best.s)) best = { s, t };
      }
      if (best) return best.t;
    }
    return null;
  }

  // Resolve one free-text entity to a canonical catalog value.
  // kind: director | actor | person | genre | theme | award | awardCategory
  resolve(kind, input) {
    if (input === null || input === undefined || input === "") return null;
    const n = norm(input);
    if (!n) return null;
    const isPerson = ["director", "actor", "person"].includes(kind);
    const list = isPerson ? this.vocab.person : this.vocab[kind] || [];
    const aliasKind = kind === "genre" ? "genre" : isPerson ? "person" : null;

    const exact = list.find((v) => norm(v) === n);
    if (exact) return { value: exact, confidence: 1 };

    if (aliasKind && ALIASES[aliasKind][n] && list.includes(ALIASES[aliasKind][n]))
      return { value: ALIASES[aliasKind][n], confidence: 0.95 };

    // Token match: "nolan" -> "Christopher Nolan", "best picture" -> "Best Picture".
    // With thousands of real people several can match; prefer the most prolific one.
    const tokenHits = list.filter((v) => {
      const nv = norm(v);
      return nv.split(" ").includes(n) || (n.length > 4 && (nv.includes(n) || n.includes(nv)));
    });
    if (tokenHits.length === 1) return { value: tokenHits[0], confidence: 0.9 };
    if (tokenHits.length > 1 && isPerson) {
      const ranked = tokenHits.sort((a, b) => this.popularity(b) - this.popularity(a));
      if (this.popularity(ranked[0]) >= 2 * this.popularity(ranked[1])) return { value: ranked[0], confidence: 0.8 };
    }

    // Typo tolerance: "spielburg" -> "Steven Spielberg"
    let best = null;
    for (const v of list) {
      const nv = norm(v);
      if (Math.abs(nv.length - n.length) > 6 && !nv.includes(n.slice(0, 3))) continue;
      const cands = [nv, ...nv.split(" ").filter((t) => t.length > 3)];
      const s = Math.max(...cands.map((c) => similarity(c, n)));
      if (!best || s > best.confidence || (s === best.confidence && this.popularity(v) > this.popularity(best.value)))
        best = { value: v, confidence: Number(s.toFixed(2)) };
    }
    return best && best.confidence >= 0.8 ? best : null;
  }

  buildSurfaces() {
    const surfaces = [];
    const lastNameOwners = new Map();
    for (const name of this.people.keys()) {
      const last = norm(name).split(" ").slice(-1)[0];
      if (last.length > 3) lastNameOwners.set(last, [...(lastNameOwners.get(last) || []), name]);
    }
    for (const kind of ["awardCategory", "genre", "theme", "award"])
      for (const v of this.vocab[kind]) surfaces.push({ kind, surface: norm(v), value: v });
    for (const [name, p] of this.people) {
      const kind = p.directed >= p.acted ? "director" : "actor";
      surfaces.push({ kind, surface: norm(name), value: name });
      // Bare last names only for well-known, unambiguous people ("nolan", "spielberg").
      const last = norm(name).split(" ").slice(-1)[0];
      const owners = lastNameOwners.get(last) || [];
      const pop = p.directed + p.acted;
      const dominant = owners.every((o) => o === name || this.popularity(o) * 3 <= pop);
      if (last.length > 3 && dominant && pop >= 2) surfaces.push({ kind, surface: last, value: name });
    }
    for (const [a, v] of Object.entries(ALIASES.genre)) surfaces.push({ kind: "genre", surface: a, value: v });
    for (const [a, v] of Object.entries(ALIASES.person)) if (this.people.has(v)) surfaces.push({ kind: this.roleOf(v), surface: a, value: v });
    for (const s of [...surfaces]) if (s.kind === "genre" || s.kind === "theme") surfaces.push({ ...s, surface: `${s.surface}s` });
    // Real titles: only distinctive ones, so "Us" or "Up" don't fire on every sentence.
    for (const m of this.movies) {
      if (m.source === "synthetic") continue;
      const t = norm(m.title.replace(/\s*\(\d{4}\)$/, ""));
      if (t.length >= 7 || (t.includes(" ") && t.length >= 5)) surfaces.push({ kind: "title", surface: t, value: m.title });
    }
    surfaces.sort((a, b) => b.surface.length - a.surface.length);
    return surfaces.map((s) => ({ ...s, re: new RegExp(` ${escapeRe(s.surface)} `) }));
  }

  // Find every catalog entity mentioned in free text (used by the rule-based fallback planner).
  findMentions(text) {
    let t = ` ${norm(text)} `;
    const found = { director: [], actor: [], genre: [], theme: [], award: [], awardCategory: [], title: [] };

    for (const m of String(text).matchAll(/movie\s*#?\s*0*(\d{1,4})\b/gi)) {
      const tt = this.resolveTitle(m[0]);
      if (tt) found.title.push(tt);
    }
    for (const s of this.surfaces) {
      if (!t.includes(` ${s.surface} `)) continue; // cheap pre-check before the regex
      if (s.re.test(t)) {
        if (!found[s.kind].includes(s.value)) found[s.kind].push(s.value);
        t = t.replace(s.re, " # ");
      }
    }
    return found;
  }
}

let instance;

const loadMovies = () => {
  const files = [config.dataPath, ...config.extraDataPaths].filter((p, i, a) => a.indexOf(p) === i);
  const all = [];
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    all.push(...JSON.parse(fs.readFileSync(f, "utf8")));
  }
  return all;
};

export const getCatalog = () => {
  if (!instance) instance = new Catalog(loadMovies());
  return instance;
};

export const createCatalog = (movies) => new Catalog(movies);
export const sourcesFor = (dataset) => DATASETS[dataset] || DATASETS[DEFAULT_DATASET];
export { norm };

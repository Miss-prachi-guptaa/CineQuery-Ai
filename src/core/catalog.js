// Catalog: the in-process source of truth loaded from data/processed/movies.json.
// Used for (1) the vocabulary given to the LLM planner (schema-aware prompting),
// (2) resolving fuzzy entity names ("nolan" -> "Christopher Nolan"),
// (3) hydrating results returned by any backend.

import fs from "fs";
import { config } from "../config/env.js";

const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // é -> e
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

export const normalizeMovie = (m) => ({
  title: m.title,
  director: m.director,
  actors: m.actors || [],
  genres: Array.isArray(m.genre) ? m.genre : m.genre ? [m.genre] : m.genres || [],
  themes: m.themes || [],
  awards: (m.awards || []).map(normalizeAward).filter((a) => a && a.name && a.name !== "None"),
  year: m.year || null,
});

// Extra spellings people actually type.
const ALIASES = {
  genre: {
    "sci fi": "Sci-Fi", scifi: "Sci-Fi", "science fiction": "Sci-Fi",
    "psycho thriller": "Psychological Thriller", psychological: "Psychological Thriller",
    romantic: "Romance", "rom com": "Romance", scary: "Horror", fantastical: "Fantasy",
    "crime thriller": "Crime",
  },
  person: { leo: "Leonardo DiCaprio", "di caprio": "Leonardo DiCaprio", pta: "Paul Thomas Anderson", denzel: "Denzel Washington", scarjo: "Scarlett Johansson", bong: "Bong Joon-ho", cuaron: "Alfonso Cuarón" },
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

class Catalog {
  constructor(movies) {
    this.movies = movies.map(normalizeMovie);
    this.byTitle = new Map(this.movies.map((m) => [m.title, m]));
    const uniq = (arr) => [...new Set(arr)].sort();
    this.vocab = {
      director: uniq(this.movies.map((m) => m.director)),
      actor: uniq(this.movies.flatMap((m) => m.actors)),
      genre: uniq(this.movies.flatMap((m) => m.genres)),
      theme: uniq(this.movies.flatMap((m) => m.themes)),
      award: uniq(this.movies.flatMap((m) => m.awards.map((a) => a.name))),
      awardCategory: uniq(this.movies.flatMap((m) => m.awards.map((a) => a.category)).filter(Boolean)),
    };
    this.vocab.person = uniq([...this.vocab.director, ...this.vocab.actor]);
  }

  get stats() {
    return {
      movies: this.movies.length,
      directors: this.vocab.director.length,
      actors: this.vocab.actor.length,
      genres: this.vocab.genre.length,
      themes: this.vocab.theme.length,
      awardWins: this.movies.reduce((n, m) => n + m.awards.length, 0),
    };
  }

  roleOf(name) {
    if (this.vocab.director.includes(name)) return "director";
    if (this.vocab.actor.includes(name)) return "actor";
    return null;
  }

  resolveTitle(input) {
    if (!input) return null;
    if (this.byTitle.has(input)) return input;
    const m = String(input).match(/movie\s*#?\s*0*(\d{1,4})\b/i);
    if (m) {
      const t = `Movie ${m[1].padStart(4, "0")}`;
      if (this.byTitle.has(t)) return t;
    }
    const n = norm(input);
    for (const t of this.byTitle.keys()) if (norm(t) === n) return t;
    return null;
  }

  // Resolve one free-text entity to a canonical catalog value.
  // kind: director | actor | person | genre | theme | award | awardCategory
  resolve(kind, input) {
    if (input === null || input === undefined || input === "") return null;
    const n = norm(input);
    if (!n) return null;
    const list = this.vocab[kind] || [];
    const aliasKind = kind === "genre" ? "genre" : ["director", "actor", "person"].includes(kind) ? "person" : null;

    const exact = list.find((v) => norm(v) === n);
    if (exact) return { value: exact, confidence: 1 };

    if (aliasKind && ALIASES[aliasKind][n] && list.includes(ALIASES[aliasKind][n]))
      return { value: ALIASES[aliasKind][n], confidence: 0.95 };

    // Token match: "nolan" -> "Christopher Nolan", "best picture" -> "Best Picture"
    const tokenHits = list.filter((v) => {
      const toks = norm(v).split(" ");
      return toks.includes(n) || norm(v).includes(n) || n.includes(norm(v));
    });
    if (tokenHits.length === 1) return { value: tokenHits[0], confidence: 0.9 };

    // Typo tolerance: "spielburg" -> "Steven Spielberg"
    let best = null;
    for (const v of list) {
      const cands = [norm(v), ...norm(v).split(" ").filter((t) => t.length > 3)];
      const s = Math.max(...cands.map((c) => similarity(c, n)));
      if (!best || s > best.confidence) best = { value: v, confidence: Number(s.toFixed(2)) };
    }
    return best && best.confidence >= 0.75 ? best : null;
  }

  // Find every catalog entity mentioned in free text (used by the rule-based fallback planner).
  findMentions(text) {
    let t = ` ${norm(text)} `;
    const found = { director: [], actor: [], genre: [], theme: [], award: [], awardCategory: [], title: [] };

    const titleRe = /movie\s*#?\s*0*(\d{1,4})\b/gi;
    for (const m of String(text).matchAll(titleRe)) {
      const tt = this.resolveTitle(m[0]);
      if (tt) found.title.push(tt);
    }

    const take = (kind, surface, value) => {
      const re = new RegExp(` ${surface} `);
      if (re.test(t)) {
        if (!found[kind].includes(value)) found[kind].push(value);
        t = t.replace(re, " # ");
        return true;
      }
      return false;
    };

    // Longest surfaces first so "psychological thriller" wins over "thriller".
    const surfaces = [];
    for (const kind of ["awardCategory", "director", "actor", "genre", "theme", "award"]) {
      for (const v of this.vocab[kind]) {
        surfaces.push({ kind, surface: norm(v), value: v });
        if (kind === "director" || kind === "actor") {
          const last = norm(v).split(" ").slice(-1)[0];
          if (last.length > 3) surfaces.push({ kind, surface: last, value: v });
        }
      }
    }
    for (const [a, v] of Object.entries(ALIASES.genre)) surfaces.push({ kind: "genre", surface: a, value: v });
    for (const [a, v] of Object.entries(ALIASES.person))
      surfaces.push({ kind: this.roleOf(v) || "actor", surface: a, value: v });
    // simple plural forms: "thrillers", "dreams" etc.
    for (const s of [...surfaces]) if (s.kind === "genre" || s.kind === "theme") surfaces.push({ ...s, surface: `${s.surface}s` });

    surfaces.sort((a, b) => b.surface.length - a.surface.length);
    for (const s of surfaces) take(s.kind, s.surface.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), s.value);
    return found;
  }
}

let instance;

export const getCatalog = () => {
  if (!instance) {
    const raw = JSON.parse(fs.readFileSync(config.dataPath, "utf8"));
    instance = new Catalog(raw);
  }
  return instance;
};

export const createCatalog = (movies) => new Catalog(movies);
export { norm };

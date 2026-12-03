// Builds data/processed/movies.tmdb.json: real movies from TMDB in the same
// shape as movies.json, plus overview, year, rating and poster.
//
//   npm run data:tmdb              (needs TMDB_API_KEY)
//   RECENT_YEARS=3 npm run data:tmdb
//
// Sources: filmographies of the catalog's directors, TMDB top rated, popular,
// and recent releases (the "new movies"), plus every Oscar winner in data/oscars.json.
import fs from "fs";
import axios from "axios";
import { config } from "../config/env.js";

const KEY = config.tmdbApiKey;
if (!KEY) {
  console.error("TMDB_API_KEY is missing");
  process.exit(1);
}

const OUT = "data/processed/movies.tmdb.json";
const RECENT_YEARS = Number(process.env.RECENT_YEARS || 2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const api = async (path, params = {}, tries = 4) => {
  for (let i = 0; ; i++) {
    try {
      const r = await axios.get(`https://api.themoviedb.org/3${path}`, {
        params: { api_key: KEY, language: "en-US", ...params },
        timeout: 10000,
        headers: { "User-Agent": "CineQueryAI/2.0" },
      });
      return r.data;
    } catch (e) {
      if (i >= tries || (e.response && e.response.status !== 429 && e.response.status < 500)) throw e;
      await sleep(800 * 2 ** i);
    }
  }
};

const pool = async (items, n, fn) => {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const idx = i++;
        try {
          out[idx] = await fn(items[idx], idx);
        } catch (e) {
          console.warn(`  skipped ${items[idx]}: ${e.message}`);
        }
      }
    })
  );
  return out;
};

// TMDB genre names -> catalog genre names
const GENRE_MAP = { "Science Fiction": "Sci-Fi" };
const SKIP_GENRES = new Set(["Documentary", "TV Movie"]);

// TMDB keywords / overview words -> the catalog's theme vocabulary
const THEME_RULES = [
  ["Time", /\btime (travel|loop|machine)|\btime\b|\bfuture\b|\bpast\b/i],
  ["Dreams", /\bdream/i],
  ["Memory", /\bmemor|amnesia|\bforget/i],
  ["Technology", /artificial intelligence|\brobot|\btechnolog|\bcomputer|\bcyber|\bandroid|\bspace ?ship|\bhacker/i],
  ["Survival", /\bsurviv|\bstranded|\bdisaster|\bapocaly|\bwilderness/i],
  ["Love", /\blove\b|\bromance|\bromantic|\blovers?\b|\bmarriage|\bwedding/i],
  ["Identity", /\bidentity|\bcoming of age|\bself[- ]discovery|\bdouble life|\bimpostor/i],
  ["Power", /\bpower\b|\bpolitic|\bpresident|\bking\b|\bempire|\bthrone|\bmafia|\bcartel/i],
  ["Corruption", /\bcorrupt|\bbribe|\bscandal|\bcrooked/i],
  ["Isolation", /\bisolat|\bloneli|\balone\b|\bsolitude|\bremote\b/i],
  ["Reality", /\breality|\bsimulation|\bvirtual|\billusion|\bmultiverse|\bparallel world/i],
  ["Fate", /\bfate\b|\bdestiny|\bprophecy|\bchosen one/i],
  ["Freedom", /\bfreedom|\bescape|\bprison|\bslavery|\brebellion|\brevolution/i],
  ["Hope", /\bhope|\binspir|\bredemption|\bunderdog/i],
  ["Morality", /\bmoral|\brevenge|\bvengeance|\bjustice|\bguilt|\bethic/i],
];

const themesFor = (keywords, overview) => {
  const text = `${keywords.join(" | ")} | ${overview}`;
  return THEME_RULES.filter(([, re]) => re.test(text)).map(([t]) => t).slice(0, 5);
};

const main = async () => {
  const ids = new Set();
  const add = (results) => results.filter((m) => !m.adult && m.vote_count >= 150).forEach((m) => ids.add(m.id));

  // 1. Directors already in the catalog -> their real filmographies
  const synthetic = JSON.parse(fs.readFileSync("data/processed/movies.json", "utf8"));
  const directors = [...new Set(synthetic.map((m) => m.director))];
  console.log(`Director filmographies (${directors.length})…`);
  await pool(directors, 5, async (name) => {
    const p = (await api("/search/person", { query: name })).results[0];
    if (!p) return;
    const credits = await api(`/person/${p.id}/movie_credits`);
    add(credits.crew.filter((c) => c.job === "Director"));
  });

  // 2. Top rated + popular
  console.log("Top rated and popular…");
  await pool([...Array(10).keys()], 5, async (i) => add((await api("/movie/top_rated", { page: i + 1 })).results));
  await pool([...Array(5).keys()], 5, async (i) => add((await api("/movie/popular", { page: i + 1 })).results));

  // 3. Recent releases ("new movies")
  const since = new Date();
  since.setFullYear(since.getFullYear() - RECENT_YEARS);
  const today = new Date().toISOString().slice(0, 10);
  console.log(`Recent releases since ${since.toISOString().slice(0, 10)}…`);
  await pool([...Array(8).keys()], 4, async (i) =>
    add(
      (
        await api("/discover/movie", {
          page: i + 1,
          sort_by: "popularity.desc",
          "primary_release_date.gte": since.toISOString().slice(0, 10),
          "primary_release_date.lte": today,
          "vote_count.gte": 150,
        })
      ).results
    )
  );

  // 4. Oscar winners (so award questions work on real data)
  const oscars = JSON.parse(fs.readFileSync("data/oscars.json", "utf8"));
  const winners = [...oscars["Best Picture"], ...oscars["Best Director"]];
  const winnerKey = new Map();
  console.log("Oscar winners…");
  await pool(winners, 5, async ([title, year]) => {
    const r = (await api("/search/movie", { query: title, primary_release_year: year })).results[0] ||
      (await api("/search/movie", { query: title, year: year + 1 })).results[0];
    if (!r) return console.warn(`  no TMDB match for ${title} (${year})`);
    ids.add(r.id);
    winnerKey.set(`${title}|${year}`, r.id);
  });

  // 5. Details: credits + keywords in one call per movie
  const list = [...ids];
  console.log(`Fetching details for ${list.length} movies…`);
  let done = 0;
  const details = await pool(list, 8, async (id) => {
    const d = await api(`/movie/${id}`, { append_to_response: "credits,keywords" });
    if (++done % 100 === 0) console.log(`  ${done}/${list.length}`);
    return d;
  });

  const awardsById = new Map();
  for (const [cat, rows] of Object.entries(oscars)) {
    if (cat.startsWith("_")) continue;
    for (const [title, year] of rows) {
      const id = winnerKey.get(`${title}|${year}`);
      if (!id) continue;
      if (!awardsById.has(id)) awardsById.set(id, []);
      awardsById.get(id).push({ name: "Oscar", category: cat });
    }
  }

  const used = new Set(synthetic.map((m) => m.title));
  const movies = [];
  for (const d of details.filter(Boolean)) {
    const director = d.credits?.crew?.find((c) => c.job === "Director")?.name;
    const genres = (d.genres || []).map((g) => GENRE_MAP[g.name] || g.name).filter((g) => !SKIP_GENRES.has(g));
    if (!director || !genres.length || !d.release_date) continue;
    const year = Number(d.release_date.slice(0, 4));
    let title = d.title;
    if (used.has(title)) title = `${d.title} (${year})`;
    if (used.has(title)) continue;
    used.add(title);
    const keywords = (d.keywords?.keywords || []).map((k) => k.name);
    movies.push({
      title,
      director,
      actors: (d.credits?.cast || []).slice(0, 6).map((c) => c.name),
      genre: genres,
      themes: themesFor(keywords, d.overview || ""),
      awards: awardsById.get(d.id) || [],
      year,
      overview: d.overview || "",
      rating: d.vote_average ? Number(d.vote_average.toFixed(1)) : null,
      votes: d.vote_count,
      poster: d.poster_path ? `https://image.tmdb.org/t/p/w342${d.poster_path}` : null,
      tmdbId: d.id,
      source: "tmdb",
    });
  }
  movies.sort((a, b) => b.year - a.year || a.title.localeCompare(b.title));
  fs.writeFileSync(OUT, JSON.stringify(movies, null, 1));
  const recent = movies.filter((m) => m.year >= since.getFullYear()).length;
  console.log(`Wrote ${movies.length} real movies to ${OUT} (${recent} released since ${since.getFullYear()}, ${movies.filter((m) => m.awards.length).length} Oscar winners).`);
};

main().catch((e) => {
  console.error("TMDB fetch failed:", e.message);
  process.exit(1);
});

// TMDB enrichment for people (actors/directors are real people, so their
// photos are meaningful). Results are cached in memory and requests for the
// same name are de-duplicated; failures never break a query.
import axios from "axios";
import { config } from "../config/env.js";

const cache = new Map(); // name -> Promise<{image, knownFor} | null>

const fetchPerson = async (name) => {
  if (!config.tmdbApiKey) return null;
  try {
    const res = await axios.get("https://api.themoviedb.org/3/search/person", {
      params: { api_key: config.tmdbApiKey, query: name },
      timeout: 4000,
      headers: { "User-Agent": "CineQueryAI/2.0" },
    });
    const p = res.data.results?.[0];
    if (!p) return null;
    return {
      image: p.profile_path ? `https://image.tmdb.org/t/p/w342${p.profile_path}` : null,
      knownFor: p.known_for_department || null,
    };
  } catch {
    cache.delete(name); // allow a retry on the next request
    return null;
  }
};

export const getPersonImage = (name) => {
  if (!cache.has(name)) cache.set(name, fetchPerson(name));
  return cache.get(name);
};

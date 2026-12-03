// Where the API lives:
// - VITE_API_URL at build time wins (split deploys).
// - The Vercel deploy only hosts the UI, so it talks to the Render API.
// - Everywhere else (localhost, Render serving the UI itself) the API is same-origin.
const RENDER_API = "https://cinequery-ai.onrender.com";
const fallbackBase = typeof window !== "undefined" && window.location.hostname.endsWith(".vercel.app") ? RENDER_API : "";
export const API_BASE = (import.meta.env.VITE_API_URL || fallbackBase).replace(/\/$/, "");

export const getJson = async (path) => {
  const res = await fetch(`${API_BASE}${path}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
};

/**
 * POST /api/query/stream and dispatch Server-Sent Events:
 *   plan -> results -> token* -> done   (or error)
 */
export const streamQuery = async ({ query, history, useLlm, dataset, signal }, on) => {
  const res = await fetch(`${API_BASE}/api/query/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, history, useLlm, dataset }),
    signal,
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Request failed (HTTP ${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const events = buf.split("\n\n");
    buf = events.pop();
    for (const raw of events) {
      const event = raw.match(/^event: (.*)$/m)?.[1];
      const data = raw.match(/^data: (.*)$/m)?.[1];
      if (!event || !data) continue;
      on[event]?.(JSON.parse(data));
    }
  }
};

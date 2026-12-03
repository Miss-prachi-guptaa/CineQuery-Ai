// Lightweight in-process observability: request counts, per-stage latency
// percentiles, cache hit rate, LLM token usage, route distribution.

const MAX_SAMPLES = 500;

const state = {
  startedAt: Date.now(),
  requests: 0,
  errors: 0,
  cacheHits: 0,
  plannerFallbacks: 0,
  llm: { calls: 0, failures: 0, promptTokens: 0, completionTokens: 0 },
  routes: {},
  stages: {}, // stage -> [ms]
  recent: [], // last N queries (no PII beyond the query text itself)
};

const pct = (arr, p) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
};

export const metrics = {
  recordStage(stage, ms) {
    const a = (state.stages[stage] ||= []);
    a.push(ms);
    if (a.length > MAX_SAMPLES) a.shift();
  },
  recordLlm({ ok, usage }) {
    state.llm.calls++;
    if (!ok) state.llm.failures++;
    if (usage) {
      state.llm.promptTokens += usage.prompt_tokens || 0;
      state.llm.completionTokens += usage.completion_tokens || 0;
    }
  },
  recordRequest({ query, route, totalMs, cacheHit, error, plannerSource }) {
    state.requests++;
    if (error) state.errors++;
    if (cacheHit) state.cacheHits++;
    if (plannerSource === "rules") state.plannerFallbacks++;
    if (route) state.routes[route] = (state.routes[route] || 0) + 1;
    state.recent.unshift({ query, route, totalMs, cacheHit: Boolean(cacheHit), error: error || null, at: new Date().toISOString() });
    state.recent.length = Math.min(state.recent.length, 20);
    if (totalMs !== undefined) this.recordStage("total", totalMs);
  },
  snapshot() {
    const stages = {};
    for (const [k, v] of Object.entries(state.stages))
      stages[k] = { count: v.length, p50: pct(v, 50), p95: pct(v, 95) };
    return {
      uptimeSec: Math.round((Date.now() - state.startedAt) / 1000),
      requests: state.requests,
      errors: state.errors,
      cacheHitRate: state.requests ? Number((state.cacheHits / state.requests).toFixed(3)) : 0,
      plannerFallbacks: state.plannerFallbacks,
      llm: state.llm,
      routes: state.routes,
      latencyMs: stages,
      recent: state.recent,
    };
  },
};

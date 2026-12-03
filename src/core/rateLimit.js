// Fixed-window per-IP rate limiter (in-memory). Protects the LLM budget.
export const rateLimit = ({ perMinute }) => {
  const hits = new Map();
  setInterval(() => hits.clear(), 60_000).unref();
  return (req, res, next) => {
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const n = (hits.get(key) || 0) + 1;
    hits.set(key, n);
    res.setHeader("X-RateLimit-Limit", perMinute);
    res.setHeader("X-RateLimit-Remaining", Math.max(0, perMinute - n));
    if (n > perMinute) return res.status(429).json({ error: "Too many requests, please slow down." });
    next();
  };
};

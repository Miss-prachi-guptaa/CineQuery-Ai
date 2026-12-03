# CineQuery AI · web UI

React 19 + Vite + Tailwind. See the [main README](../README.md) for the whole project.

```bash
npm install
npm run dev      # http://localhost:5173, proxies /api to http://localhost:5000
npm run build    # outputs dist/, which the API server serves at /
```

For a split deploy (UI and API on different hosts) set `VITE_API_URL=https://your-api.example.com` at build time.

| File | Role |
|---|---|
| `src/App.jsx` | Conversation state, SSE streaming, views |
| `src/components/Turn.jsx` | One question: answer with citations, results / graph / trace tabs |
| `src/components/GraphView.jsx` | Force-directed subgraph (react-force-graph-2d) |
| `src/components/TraceView.jsx` | Pipeline timings, plan JSON, Cypher |
| `src/components/HowItWorks.jsx` | Architecture, design decisions, eval table |
| `src/components/MetricsPanel.jsx` | Live `/api/metrics` |
| `src/components/EntityDrawer.jsx` | Person profile and collaborators |
